import { useCallback, useEffect, useRef, useState } from "react";

import {
  DEFAULT_CONFIG,
  getSignalingUrl,
  loadConfig,
  type AppConfig,
} from "../lib/config";
import { MeshSession } from "../lib/mesh";
import { SignalingClient } from "../lib/signaling";
import type {
  ClientMessage,
  PeerInfo,
  ReactionEvent,
  ServerMessage,
} from "../types";

export type Phase = "lobby" | "joining" | "in-room";

export interface ChatEntry {
  key: string;
  from: string;
  fromName: string;
  text: string;
  sentAt: number;
}

export interface ReactionEntry extends ReactionEvent {
  key: string;
}

export interface PeerView {
  info: PeerInfo;
  stream: MediaStream | null;
  /** MediaStream は addTrack で同一インスタンスのまま変化するため、再描画用のカウンタ。 */
  epoch: number;
  connectionState: RTCPeerConnectionState;
}

export interface JoinOptions {
  room: string;
  name: string;
  mic: boolean;
  cam: boolean;
}

export interface UsePeerTalk {
  phase: Phase;
  roomId: string;
  selfId: string | null;
  selfName: string;
  peers: Record<string, PeerView>;
  localStream: MediaStream | null;
  previewStream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  hand: boolean;
  messages: ChatEntry[];
  reactions: ReactionEntry[];
  error: string | null;
  config: AppConfig;
  join(options: JoinOptions): Promise<void>;
  /** ロビーのカメラプレビュー用。取得済みなら再利用します。 */
  preparePreview(): Promise<void>;
  leave(): void;
  toggleMic(): void;
  toggleCam(): void;
  toggleShare(): Promise<void>;
  toggleHand(): void;
  sendChat(text: string): void;
  sendReaction(emoji: string): void;
  clearError(): void;
}

export function usePeerTalk(): UsePeerTalk {
  const [phase, setPhase] = useState<Phase>("lobby");
  const [roomId, setRoomId] = useState("");
  const [selfId, setSelfId] = useState<string | null>(null);
  const [selfName, setSelfName] = useState("");
  const [peers, setPeers] = useState<Record<string, PeerView>>({});
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [hand, setHand] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [reactions, setReactions] = useState<ReactionEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);

  const signalingRef = useRef<SignalingClient | null>(null);
  const meshRef = useRef<MeshSession | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const displayTrackRef = useRef<MediaStreamTrack | null>(null);
  const configRef = useRef<AppConfig>(DEFAULT_CONFIG);
  const errorRef = useRef<string | null>(null);
  const sharingRef = useRef(false);
  const camOnRef = useRef(true);
  const busyRef = useRef(false);
  const previewBusyRef = useRef(false);
  const intentionalCloseRef = useRef(false);
  const joinTimerRef = useRef<number | null>(null);

  const clearJoinTimer = useCallback(() => {
    if (joinTimerRef.current !== null) {
      window.clearTimeout(joinTimerRef.current);
      joinTimerRef.current = null;
    }
  }, []);

  const setErrorSafe = useCallback((value: string | null) => {
    errorRef.current = value;
    setError(value);
  }, []);

  const clearError = useCallback(() => setErrorSafe(null), [setErrorSafe]);

  const stopMedia = useCallback(() => {
    const display = displayTrackRef.current;
    displayTrackRef.current = null;
    if (display) {
      display.onended = null;
      display.stop();
    }

    const stream = localStreamRef.current;
    localStreamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
    }
  }, []);

  const resetSession = useCallback(() => {
    clearJoinTimer();
    meshRef.current?.close();
    meshRef.current = null;
    signalingRef.current = null;
    stopMedia();

    sharingRef.current = false;
    camOnRef.current = true;
    setSharing(false);
    setHand(false);
    setMicOn(true);
    setCamOn(true);
    setLocalStream(null);
    setPreviewStream(null);
    setPeers({});
    setMessages([]);
    setReactions([]);
    setSelfId(null);
    setRoomId("");
    setPhase("lobby");
  }, [clearJoinTimer, stopMedia]);

  const handleDisconnect = useCallback(() => {
    if (intentionalCloseRef.current) return;

    resetSession();
    if (!errorRef.current) {
      setErrorSafe("サーバーとの接続が切れました。もう一度入室してください。");
    }
  }, [resetSession, setErrorSafe]);

  const handleMessage = useCallback(
    (message: ServerMessage) => {
      switch (message.type) {
        case "joined": {
          const stream = localStreamRef.current;
          if (!stream) {
            setErrorSafe("ローカルメディアの初期化に失敗しました");
            return;
          }

          clearJoinTimer();
          setSelfId(message.selfId);
          setRoomId(message.room);
          setPhase("in-room");
          setErrorSafe(null);

          const mesh = new MeshSession(
            message.selfId,
            stream,
            configRef.current.iceServers,
            (outbound: ClientMessage) => {
              signalingRef.current?.trySend(outbound);
            },
            {
              onStreamsChanged: (peerId, remoteStream) => {
                setPeers((previous) => {
                  const current = previous[peerId];
                  if (!current) return previous;
                  return {
                    ...previous,
                    [peerId]: {
                      ...current,
                      stream: remoteStream,
                      epoch: current.epoch + 1,
                    },
                  };
                });
              },
              onConnectionStateChange: (peerId, state) => {
                setPeers((previous) => {
                  const current = previous[peerId];
                  if (!current) return previous;
                  return {
                    ...previous,
                    [peerId]: { ...current, connectionState: state },
                  };
                });
              },
              onError: (text) => setErrorSafe(text),
            },
          );
          meshRef.current = mesh;

          const initial: Record<string, PeerView> = {};
          for (const info of message.peers ?? []) {
            initial[info.id] = {
              info,
              stream: null,
              epoch: 0,
              connectionState: "new",
            };
          }
          setPeers(initial);

          // 新規参加者から既存参加者へ offer を出す (glare を避ける)。
          for (const info of message.peers ?? []) {
            void mesh.connectTo(info.id, info.name);
          }

          // 招待リンク用に会議室 ID を URL へ残す。
          const url = new URL(window.location.href);
          url.searchParams.set("room", message.room);
          window.history.replaceState(null, "", url);
          break;
        }

        case "peer-joined": {
          const info = message.peer;
          setPeers((previous) => {
            if (previous[info.id]) {
              return { ...previous, [info.id]: { ...previous[info.id], info } };
            }
            return {
              ...previous,
              [info.id]: {
                info,
                stream: null,
                epoch: 0,
                connectionState: "new",
              },
            };
          });
          // 新規参加者が offer を送ってくるので、こちらからは offer しない。
          meshRef.current?.ensurePeer(info.id, info.name);
          break;
        }

        case "peer-left": {
          meshRef.current?.removePeer(message.peerId);
          setPeers((previous) => {
            if (!previous[message.peerId]) return previous;
            const next = { ...previous };
            delete next[message.peerId];
            return next;
          });
          break;
        }

        case "peer-state": {
          const info = message.peer;
          setPeers((previous) => {
            const current = previous[info.id];
            if (!current) return previous;
            return { ...previous, [info.id]: { ...current, info } };
          });
          break;
        }

        case "offer":
        case "answer":
        case "ice": {
          void meshRef.current?.handleSignal(message);
          break;
        }

        case "chat": {
          const chat = message.chat;
          setMessages((previous) => [
            ...previous.slice(-499),
            {
              key: `${chat.from}-${chat.sentAt}-${Math.random()
                .toString(36)
                .slice(2, 8)}`,
              from: chat.from,
              fromName: chat.fromName,
              text: chat.text,
              sentAt: chat.sentAt,
            },
          ]);
          break;
        }

        case "reaction": {
          const reaction = message.reaction;
          setReactions((previous) => [
            ...previous.slice(-19),
            {
              ...reaction,
              key: `reaction-${reaction.from}-${reaction.sentAt}-${Math.random()
                .toString(36)
                .slice(2, 7)}`,
            },
          ]);
          break;
        }

        case "error": {
          setErrorSafe(message.message);
          break;
        }
      }
    },
    [clearJoinTimer, setErrorSafe],
  );

  useEffect(() => {
    void loadConfig().then((loaded) => {
      configRef.current = loaded;
      setConfig(loaded);
    });
  }, []);

  // アンマウント時 (タブを閉じる直前を含む) に接続とメディアを解放する。
  useEffect(() => {
    return () => {
      intentionalCloseRef.current = true;
      clearJoinTimer();
      meshRef.current?.close();
      signalingRef.current?.close();
      const display = displayTrackRef.current;
      if (display) display.stop();
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  /**
   * ロビー用のプレビュー映像を用意します。
   * ここで取得した MediaStream は入室時にそのまま再利用するため、
   * カメラ / マイクの許可ダイアログが二重に出ることはありません。
   */
  const preparePreview = useCallback(async () => {
    if (busyRef.current || previewBusyRef.current || localStreamRef.current) {
      return;
    }
    previewBusyRef.current = true;
    try {
      const stream = await acquireMedia(true, true);
      // 取得中に入室が始まった場合は、このストリームを使わず破棄する。
      if (busyRef.current || phase !== "lobby") {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      setPreviewStream(stream);
    } catch {
      // ロビーでは許可待ちの間だけプレースホルダーを表示する。
      // 実際の入室時に acquireMedia が再試行する。
    } finally {
      previewBusyRef.current = false;
    }
  }, [phase]);

  const join = useCallback(
    async (options: JoinOptions) => {
      if (busyRef.current || phase === "in-room") return;
      busyRef.current = true;
      intentionalCloseRef.current = false;
      setErrorSafe(null);
      setPhase("joining");

      const room = options.room.trim();
      const name = options.name.trim();

      try {
        if (!room || !name) {
          throw new Error("会議室 ID と表示名を入力してください");
        }
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(room)) {
          throw new Error(
            "会議室 ID は英数字とハイフン・アンダースコア (64 文字以内) で入力してください",
          );
        }

        setSelfName(name);

        // ロビーで取得済みのストリームがあれば再利用する。
        // カメラ / マイクを OFF で入室してもトラック自体は保持するため、
        // 入室後にボタンで ON へ戻せる。
        let stream = localStreamRef.current;
        if (!stream) {
          stream = await acquireMedia(options.mic, options.cam);
          localStreamRef.current = stream;
          setLocalStream(stream);
        }
        applyLocalMediaState(stream, options.mic, options.cam);
        setPreviewStream(stream);
        setMicOn(options.mic);
        setCamOn(options.cam);
        camOnRef.current = options.cam;

        const loaded = await loadConfig();
        configRef.current = loaded;
        setConfig(loaded);

        const signaling = new SignalingClient(getSignalingUrl(room), {
          onMessage: handleMessage,
          onClose: handleDisconnect,
        });
        signalingRef.current = signaling;
        await signaling.connect();

        signaling.send({
          type: "join",
          room,
          name,
          mic: options.mic,
          cam: options.cam,
          sharing: false,
          hand: false,
        });

        // サーバーが joined を返さない場合に備えてタイムアウトを設ける。
        joinTimerRef.current = window.setTimeout(() => {
          if (signalingRef.current !== signaling) return;
          joinTimerRef.current = null;
          signalingRef.current = null;
          signaling.close();
          stopMedia();
          setLocalStream(null);
          setPreviewStream(null);
          setSharing(false);
          setPhase("lobby");
          setErrorSafe(
            "入室がタイムアウトしました。シグナリングサーバーが応答しているか確認してください。",
          );
        }, 15000);

        // 以降は joined メッセージで in-room へ遷移する。
      } catch (caught) {
        clearJoinTimer();
        intentionalCloseRef.current = true;
        signalingRef.current?.close();
        signalingRef.current = null;
        meshRef.current?.close();
        meshRef.current = null;
        stopMedia();

        setLocalStream(null);
        setPreviewStream(null);
        setPhase("lobby");
        setErrorSafe(describeMediaError(caught));
      } finally {
        busyRef.current = false;
      }
    },
    [phase, handleMessage, handleDisconnect, setErrorSafe, stopMedia, clearJoinTimer],
  );

  const leave = useCallback(() => {
    intentionalCloseRef.current = true;
    meshRef.current?.close();
    meshRef.current = null;
    signalingRef.current?.close();
    signalingRef.current = null;
    resetSession();
    setErrorSafe(null);

    const url = new URL(window.location.href);
    url.searchParams.delete("room");
    window.history.replaceState(null, "", url);
  }, [resetSession, setErrorSafe]);

  const toggleMic = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) {
      setErrorSafe("マイクが利用できません");
      return;
    }
    const next = !track.enabled;
    track.enabled = next;
    setMicOn(next);
    signalingRef.current?.trySend({ type: "state", mic: next });
  }, [setErrorSafe]);

  const toggleCam = useCallback(() => {
    if (sharingRef.current) return;
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (!track) {
      setErrorSafe("カメラが利用できません");
      return;
    }
    const next = !track.enabled;
    track.enabled = next;
    camOnRef.current = next;
    setCamOn(next);
    signalingRef.current?.trySend({ type: "state", cam: next });
  }, [setErrorSafe]);

  const stopSharing = useCallback(async () => {
    if (!sharingRef.current) return;
    sharingRef.current = false;

    const display = displayTrackRef.current;
    displayTrackRef.current = null;
    if (display) {
      display.onended = null;
      display.stop();
    }

    const camera = localStreamRef.current?.getVideoTracks()[0] ?? null;
    if (camera) {
      camera.enabled = camOnRef.current;
    }

    await meshRef.current?.replaceVideoTrack(camera);

    setSharing(false);
    setPreviewStream(localStreamRef.current);
    signalingRef.current?.trySend({ type: "state", sharing: false });
  }, []);

  const toggleShare = useCallback(async () => {
    if (sharingRef.current) {
      await stopSharing();
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setErrorSafe("このブラウザは画面共有に対応していません");
      return;
    }

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15 },
        audio: false,
      });
      const track = display.getVideoTracks()[0];
      if (!track) {
        throw new Error("画面トラックを取得できませんでした");
      }

      sharingRef.current = true;
      displayTrackRef.current = track;
      setSharing(true);

      track.onended = () => {
        void stopSharing();
      };

      // 画面共有中はカメラを止めて帯域とプライバシーを守る。
      const camera = localStreamRef.current?.getVideoTracks()[0];
      if (camera) {
        camera.enabled = false;
      }

      await meshRef.current?.replaceVideoTrack(track);
      setPreviewStream(new MediaStream([track]));
      signalingRef.current?.trySend({ type: "state", sharing: true });
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === "NotAllowedError") {
        return; // ユーザーが選択ダイアログをキャンセルした
      }
      setErrorSafe(`画面共有を開始できませんでした: ${describeMediaError(caught)}`);
    }
  }, [setErrorSafe, stopSharing]);

  const toggleHand = useCallback(() => {
    const next = !hand;
    setHand(next);
    signalingRef.current?.trySend({ type: "state", hand: next });
  }, [hand]);

  const sendReaction = useCallback((emoji: string) => {
    const value = emoji.trim();
    if (!value) return;
    signalingRef.current?.trySend({ type: "reaction", emoji: value });
  }, []);

  const sendChat = useCallback(
    (text: string) => {
      const value = text.trim();
      if (!value) return;
      try {
        signalingRef.current?.send({ type: "chat", text: value });
      } catch (caught) {
        setErrorSafe(describeMediaError(caught));
      }
    },
    [setErrorSafe],
  );

  return {
    phase,
    roomId,
    selfId,
    selfName,
    peers,
    localStream,
    previewStream,
    micOn,
    camOn,
    sharing,
    hand,
    messages,
    reactions,
    error,
    config,
    join,
    preparePreview,
    leave,
    toggleMic,
    toggleCam,
    toggleShare,
    toggleHand,
    sendChat,
    sendReaction,
    clearError,
  };
}

/** 取得済みストリームの有効 / 無効だけを切り替えます (再取得しない)。 */
function applyLocalMediaState(
  stream: MediaStream,
  mic: boolean,
  cam: boolean,
): void {
  for (const track of stream.getAudioTracks()) {
    track.enabled = mic;
  }
  for (const track of stream.getVideoTracks()) {
    track.enabled = cam;
  }
}

async function acquireMedia(mic: boolean, cam: boolean): Promise<MediaStream> {
  if (!mic && !cam) {
    return new MediaStream();
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("このブラウザはカメラ・マイクに対応していません");
  }

  const constraints: MediaStreamConstraints = {
    audio: mic
      ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      : false,
    video: cam
      ? {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
          facingMode: "user",
        }
      : false,
  };

  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (caught) {
    if (mic && cam) {
      // カメラだけ / マイクだけが使えない環境では、使える方だけで参加する。
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
      } catch {
        // 音声も失敗した場合は映像のみを試す。
      }
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: true,
        });
      } catch {
        // どちらも失敗した場合は元のエラーを表示する。
      }
    }
    throw caught;
  }
}

function describeMediaError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotAllowedError":
        return "カメラ / マイクの使用が許可されませんでした。ブラウザの設定を確認してください。";
      case "NotFoundError":
        return "カメラ / マイクが見つかりませんでした。";
      case "NotReadableError":
        return "カメラ / マイクが他のアプリで使用されています。";
      case "OverconstrainedError":
        return "要求した解像度でカメラを開始できませんでした。";
      default:
        return error.message || error.name;
    }
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
