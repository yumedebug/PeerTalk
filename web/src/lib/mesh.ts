import type {
  ClientMessage,
  IceCandidatePayload,
  ServerMessage,
} from "../types";

export interface MeshCallbacks {
  /** リモートトラックが追加されたときに呼ばれます。stream は同一インスタンスです。 */
  onStreamsChanged(peerId: string, stream: MediaStream): void;
  onConnectionStateChange(peerId: string, state: RTCPeerConnectionState): void;
  onError(message: string): void;
}

interface MeshPeer {
  id: string;
  pc: RTCPeerConnection;
  stream: MediaStream;
  /** polite 側は offer 衝突時に rollback して相手の offer を受け入れます。 */
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pendingCandidates: IceCandidatePayload[];
  videoSender: RTCRtpSender | null;
  /** 進行中の交渉が終わったら offer を送り直すためのフラグ。 */
  needsOffer: boolean;
}

/**
 * P2P メッシュの RTCPeerConnection を管理します。
 *
 * - 入室時に既存参加者へ向けて、新規参加者だけが offer を出します。
 * - 以降の offer 衝突に備えて perfect negotiation (polite/impolite) も実装しています。
 * - 音声・映像は各自の MediaStream を addTrack し、画面共有は replaceTrack で差し替えます。
 */
export class MeshSession {
  private readonly peers = new Map<string, MeshPeer>();
  private audioTrack: MediaStreamTrack | null;
  private videoTrack: MediaStreamTrack | null;
  private closed = false;

  constructor(
    private readonly selfId: string,
    private readonly localStream: MediaStream,
    private readonly iceServers: RTCIceServer[],
    private readonly send: (message: ClientMessage) => void,
    private readonly callbacks: MeshCallbacks,
  ) {
    this.audioTrack = localStream.getAudioTracks()[0] ?? null;
    this.videoTrack = localStream.getVideoTracks()[0] ?? null;
  }

  /** ピアを作成済みならそのまま返します。 */
  ensurePeer(peerId: string, name: string): void {
    if (this.closed || this.peers.has(peerId)) return;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      bundlePolicy: "max-bundle",
    });
    const stream = new MediaStream();

    const peer: MeshPeer = {
      id: peerId,
      pc,
      stream,
      // ID の辞書順で決定的に役割を分ける。
      polite: this.selfId > peerId,
      makingOffer: false,
      ignoreOffer: false,
      pendingCandidates: [],
      videoSender: null,
      needsOffer: false,
    };

    if (this.audioTrack) {
      pc.addTrack(this.audioTrack, this.localStream);
    }

    if (this.videoTrack) {
      peer.videoSender = pc.addTrack(this.videoTrack, this.localStream);
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      try {
        this.send({
          type: "ice",
          to: peerId,
          candidate: event.candidate.toJSON() as IceCandidatePayload,
        });
      } catch {
        // 退出直後などは送信できない。無視してよい。
      }
    };

    pc.ontrack = (event) => {
      const already = stream.getTracks().some((track) => track.id === event.track.id);
      if (!already) {
        stream.addTrack(event.track);
      }
      this.callbacks.onStreamsChanged(peerId, stream);
      event.track.addEventListener("ended", () => {
        stream.removeTrack(event.track);
        this.callbacks.onStreamsChanged(peerId, stream);
      });
    };

    pc.onconnectionstatechange = () => {
      this.callbacks.onConnectionStateChange(peerId, pc.connectionState);
    };

    this.peers.set(peerId, peer);
    // name は現状ログ用途のみ。将来のデバッグ表示用に保持してもよい。
    void name;
  }

  /** 新規参加者から既存参加者へ最初の offer を送ります。 */
  async connectTo(peerId: string, name: string): Promise<void> {
    this.ensurePeer(peerId, name);
    await this.makeOffer(peerId);
  }

  /** サーバーから中継された offer / answer / ICE を処理します。 */
  async handleSignal(message: ServerMessage): Promise<void> {
    if (message.type === "offer") {
      await this.handleOffer(message.from, message.fromName, message.sdp);
      return;
    }
    if (message.type === "answer") {
      await this.handleAnswer(message.from, message.sdp);
      return;
    }
    if (message.type === "ice") {
      await this.handleCandidate(
        message.from,
        message.fromName,
        message.candidate,
      );
    }
  }

  private async makeOffer(peerId: string): Promise<void> {
    const peer = this.peers.get(peerId);
    if (!peer || this.closed) return;
    if (peer.makingOffer || peer.pc.signalingState !== "stable") {
      // 交渉中に要求された分は、answer / offer 処理の完了後に送り直す。
      peer.needsOffer = true;
      return;
    }

    peer.makingOffer = true;
    try {
      const offer = await peer.pc.createOffer();
      // この間にリモート offer を適用していたら、こちらからは offer しない。
      if (peer.pc.signalingState !== "stable") return;
      await peer.pc.setLocalDescription(offer);
      if (!offer.sdp) {
        throw new Error("SDP が空です");
      }
      this.send({ type: "offer", to: peerId, sdp: offer.sdp });
    } catch (error) {
      if (!this.closed) {
        this.callbacks.onError(
          `接続の確立に失敗しました: ${describeError(error)}`,
        );
      }
    } finally {
      peer.makingOffer = false;
      if (peer.needsOffer && !this.closed) {
        peer.needsOffer = false;
        void this.makeOffer(peerId);
      }
    }
  }

  private async handleOffer(
    from: string,
    fromName: string,
    sdp: string,
  ): Promise<void> {
    this.ensurePeer(from, fromName);
    const peer = this.peers.get(from);
    if (!peer) return;

    const collision =
      peer.pc.signalingState !== "stable" &&
      peer.pc.signalingState !== "have-remote-offer";
    peer.ignoreOffer = !peer.polite && collision;
    if (peer.ignoreOffer) {
      // impolite 側は自分の offer を優先する。相手 (polite) が rollback して答える。
      return;
    }

    try {
      if (collision && peer.polite) {
        await peer.pc.setLocalDescription({ type: "rollback" });
      }
      await peer.pc.setRemoteDescription({ type: "offer", sdp });
      await this.flushCandidates(peer);

      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      if (!answer.sdp) {
        throw new Error("answer SDP が空です");
      }
      this.send({ type: "answer", to: from, sdp: answer.sdp });

      // 相手の offer に含まれなかったローカルトラックは answer では追加できない。
      // 例: カメラ OFF の新規参加者に、既存参加者のカメラ / 画面共有を届ける場合。
      // ここでこちらから再ネゴシエーションして m-line を追加する。
      if (this.hasUnnegotiatedLocalTracks(peer)) {
        void this.makeOffer(from);
      } else if (peer.needsOffer) {
        peer.needsOffer = false;
        void this.makeOffer(from);
      }
    } catch (error) {
      if (!peer.ignoreOffer) {
        this.callbacks.onError(
          `offer の処理に失敗しました: ${describeError(error)}`,
        );
      }
    }
  }

  private async handleAnswer(from: string, sdp: string): Promise<void> {
    const peer = this.peers.get(from);
    if (!peer) return;

    try {
      await peer.pc.setRemoteDescription({ type: "answer", sdp });
      await this.flushCandidates(peer);

      if (peer.needsOffer) {
        peer.needsOffer = false;
        void this.makeOffer(from);
      }
    } catch (error) {
      if (!peer.ignoreOffer) {
        this.callbacks.onError(
          `answer の処理に失敗しました: ${describeError(error)}`,
        );
      }
    }
  }

  private async handleCandidate(
    from: string,
    fromName: string,
    candidate: IceCandidatePayload,
  ): Promise<void> {
    this.ensurePeer(from, fromName);
    const peer = this.peers.get(from);
    if (!peer) return;

    if (!peer.pc.remoteDescription) {
      peer.pendingCandidates.push(candidate);
      return;
    }

    try {
      await peer.pc.addIceCandidate(candidate);
    } catch {
      // 古い世代の candidate や、無視した offer に属する candidate は失敗する。
      // 接続自体は継続できるためログだけに留める。
      if (!peer.ignoreOffer) {
        console.debug("PeerTalk: failed to add ICE candidate", candidate);
      }
    }
  }

  private async flushCandidates(peer: MeshPeer): Promise<void> {
    const queued = peer.pendingCandidates.splice(0);
    for (const candidate of queued) {
      try {
        await peer.pc.addIceCandidate(candidate);
      } catch (error) {
        console.debug("PeerTalk: failed to add queued ICE candidate", error);
      }
    }
  }

  /** answer に含まれず、まだ SDP に載っていないローカルトラックがあるか。 */
  private hasUnnegotiatedLocalTracks(peer: MeshPeer): boolean {
    return peer.pc
      .getTransceivers()
      .some(
        (transceiver) =>
          transceiver.mid === null && transceiver.sender.track !== null,
      );
  }

  /**
   * 送信映像トラックを差し替えます (画面共有の開始 / 停止)。
   *
   * カメラ OFF で入室した場合は映像の m-line がまだ無い (または相手の映像を
   * 受信する recvonly しか無い) ため、その場合は direction を sendrecv に変えて
   * 再ネゴシエーションします。カメラ ON の通常ケースでは replaceTrack だけで
   * 完結し、再ネゴシエーションは発生しません。
   */
  async replaceVideoTrack(track: MediaStreamTrack | null): Promise<void> {
    this.videoTrack = track;

    for (const peer of this.peers.values()) {
      let sender = peer.videoSender;
      let transceiver = sender
        ? (peer.pc
            .getTransceivers()
            .find((candidate) => candidate.sender === sender) ?? null)
        : null;

      // 交渉済みの映像 transceiver を優先的に再利用する。
      if (!transceiver || transceiver.mid === null) {
        const negotiated = peer.pc
          .getTransceivers()
          .find(
            (candidate) =>
              candidate.mid !== null && candidate.receiver.track.kind === "video",
          );
        if (negotiated) {
          transceiver = negotiated;
          sender = negotiated.sender;
        }
      }

      if (!sender) {
        if (!track) continue;
        // 映像 m-line がまだ無い場合だけ、ここで追加して再ネゴシエーションする。
        sender = peer.pc.addTrack(track, this.localStream);
        peer.videoSender = sender;
        await this.makeOffer(peer.id);
        continue;
      }

      peer.videoSender = sender;
      try {
        await sender.replaceTrack(track);
      } catch (error) {
        this.callbacks.onError(
          `映像トラックの差し替えに失敗しました: ${describeError(error)}`,
        );
        continue;
      }

      if (!track || !transceiver) continue;

      // 交渉済みの direction が受信専用なら、送信できるよう再ネゴシエーションする。
      if (transceiver.direction !== "sendrecv") {
        transceiver.direction = "sendrecv";
      }
      if (
        transceiver.currentDirection !== "sendrecv" &&
        transceiver.currentDirection !== "sendonly"
      ) {
        await this.makeOffer(peer.id);
      }
    }
  }

  removePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.onconnectionstatechange = null;
    peer.pc.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const peer of this.peers.values()) {
      peer.pc.onicecandidate = null;
      peer.pc.ontrack = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.close();
    }
    this.peers.clear();
  }
}

function describeError(error: unknown): string {
  if (error instanceof DOMException) {
    return error.message || error.name;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
