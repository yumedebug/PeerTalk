import type { ClientMessage, ServerMessage } from "../types";

export interface SignalingHandlers {
  onMessage(message: ServerMessage): void;
  onClose(): void;
}

/**
 * シグナリング用 WebSocket の薄いラッパー。
 * JSON のシリアライズと、open 前の送信エラーだけを扱います。
 */
export class SignalingClient {
  private socket: WebSocket | null = null;
  private closedByUs = false;

  constructor(
    private readonly url: string,
    private readonly handlers: SignalingHandlers,
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let opened = false;
      const socket = new WebSocket(this.url);
      this.socket = socket;
      socket.binaryType = "arraybuffer";

      const failBeforeOpen = (event: Event) => {
        if (opened) return;
        opened = true;
        reject(new Error(`シグナリングサーバーに接続できませんでした (${this.url})`));
        // onclose も続けて発火するため、ここでは reject のみ行う。
        void event;
      };

      socket.onopen = () => {
        if (opened) {
          // onerror → onopen の順で来た場合は開けた方を優先する。
          return;
        }
        opened = true;
        resolve();
      };

      socket.onerror = failBeforeOpen;

      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const message = JSON.parse(event.data) as ServerMessage;
          if (message && typeof message.type === "string") {
            this.handlers.onMessage(message);
          }
        } catch (error) {
          console.warn("PeerTalk: invalid signaling message", error);
        }
      };

      socket.onclose = () => {
        this.socket = null;
        if (!opened) {
          opened = true;
          reject(new Error(`シグナリングサーバーに接続できませんでした (${this.url})`));
          return;
        }
        if (!this.closedByUs) {
          this.handlers.onClose();
        }
      };
    });
  }

  send(message: ClientMessage): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error("シグナリング接続が確立されていません");
    }
    socket.send(JSON.stringify(message));
  }

  /** 接続が OPEN のときだけ送信します (状態更新のベストエフォート用)。 */
  trySend(message: ClientMessage): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
  }

  close(): void {
    this.closedByUs = true;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.close(1000, "leaving");
    }
  }
}
