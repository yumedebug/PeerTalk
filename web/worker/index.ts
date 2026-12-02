/**
 * Cloudflare Workers entry point for PeerTalk.
 *
 * - `/ws` is the WebRTC signaling endpoint. One Durable Object per room
 *   relays SDP / ICE between peers; media never reaches Cloudflare.
 * - `/api/config` exposes ICE servers and room limits to the client.
 * - Everything else is served from the Vite build in `dist/`.
 *
 * The wire protocol is identical to the Go server (server/internal/signaling).
 */

interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace;
  MAX_PEERS_PER_ROOM?: string;
  STUN_URLS?: string;
  TURN_USERNAME?: string;
  TURN_PASSWORD?: string;
}

interface IceServerConfig {
  urls: string[];
  username?: string;
  credential?: string;
}

interface SocketAttachment {
  joined: boolean;
  peerId: string;
  name: string;
  mic: boolean;
  cam: boolean;
  sharing: boolean;
  hand: boolean;
  rateStart: number;
  rateCount: number;
}

interface PeerInfo {
  id: string;
  name: string;
  mic: boolean;
  cam: boolean;
  sharing: boolean;
  hand: boolean;
}

const ROOM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGE_BYTES = 64 * 1024;
const CHAT_MAX_LENGTH = 2000;
const RATE_WINDOW_MS = 10_000;
const RATE_MAX = 300;

// 許可するリアクション。Go 版 (server/internal/signaling/messages.go) と揃えること。
const ALLOWED_REACTIONS = new Set([
  "👍",
  "🎉",
  "👏",
  "❤️",
  "😂",
  "😮",
  "🙌",
  "🔥",
]);

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
    },
  });
}

function sendJson(ws: WebSocket, value: unknown): void {
  try {
    ws.send(JSON.stringify(value));
  } catch {
    /* socket already closed */
  }
}

function sendError(ws: WebSocket, message: string): void {
  sendJson(ws, { type: "error", message });
}

function randomPeerId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function runeLength(value: string): number {
  return Array.from(value).length;
}

function maxPeers(env: Env): number {
  const parsed = Number.parseInt(env.MAX_PEERS_PER_ROOM ?? "6", 10);
  if (!Number.isFinite(parsed)) return 6;
  return Math.min(16, Math.max(2, parsed));
}

function iceServers(env: Env): IceServerConfig[] {
  const urls = (env.STUN_URLS ?? "stun:stun.l.google.com:19302")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
  const server: IceServerConfig = {
    urls: urls.length > 0 ? urls : ["stun:stun.l.google.com:19302"],
  };
  if (env.TURN_USERNAME && env.TURN_PASSWORD) {
    server.username = env.TURN_USERNAME;
    server.credential = env.TURN_PASSWORD;
  }
  return [server];
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/healthz") {
      return jsonResponse({ status: "ok", topology: "mesh" });
    }

    if (url.pathname === "/api/config") {
      return jsonResponse({
        iceServers: iceServers(env),
        maxPeersPerRoom: maxPeers(env),
        chatMaxLength: CHAT_MAX_LENGTH,
        topology: "mesh",
      });
    }

    if (url.pathname === "/ws") {
      const room = url.searchParams.get("room") ?? "";
      if (!ROOM_RE.test(room)) {
        return new Response("Invalid room id", { status: 400 });
      }
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const id = env.ROOMS.idFromName(room);
      return env.ROOMS.get(id).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};

/**
 * One Durable Object per room. It keeps the member list in WebSocket
 * attachments (survives hibernation) and only relays signaling/chat.
 */
export class Room {
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      joined: false,
      peerId: randomPeerId(),
      name: "",
      mic: true,
      cam: true,
      sharing: false,
      hand: false,
      rateStart: Date.now(),
      rateCount: 0,
    } satisfies SocketAttachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") {
      ws.close(4003, "binary-not-allowed");
      return;
    }
    if (new TextEncoder().encode(message).length > MAX_MESSAGE_BYTES) {
      ws.close(4009, "message-too-large");
      return;
    }

    const attachment = this.attachment(ws);
    if (!attachment) return;

    if (!this.takeRateLimit(ws, attachment)) return;

    let value: unknown;
    try {
      value = JSON.parse(message);
    } catch {
      return;
    }
    if (!value || typeof value !== "object") return;
    const data = value as Record<string, unknown>;

    if (!attachment.joined) {
      if (data.type === "join") {
        this.handleJoin(ws, attachment, data);
        return;
      }
      sendError(ws, "join a room before sending messages");
      return;
    }

    switch (data.type) {
      case "offer":
      case "answer":
        this.handleSdp(ws, attachment, data);
        return;
      case "ice":
        this.handleIce(attachment, data);
        return;
      case "chat":
        this.handleChat(ws, attachment, data);
        return;
      case "reaction":
        this.handleReaction(ws, attachment, data);
        return;
      case "state":
        this.handleState(ws, attachment, data);
        return;
      case "join":
        sendError(ws, "already joined a room");
        return;
      default:
        sendError(ws, `unknown message type: ${String(data.type ?? "")}`);
    }
  }

  async webSocketClose(
    ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    this.leave(ws);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    this.leave(ws);
  }

  // -------------------------------------------------------------------------
  // Join / leave
  // -------------------------------------------------------------------------

  private handleJoin(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): void {
    const room = this.ctx.id.name ?? "";
    const requestedRoom =
      typeof data.room === "string" ? data.room.trim() : "";
    if (requestedRoom && requestedRoom !== room) {
      sendError(ws, "room does not match the signaling endpoint");
      return;
    }

    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (name === "" || runeLength(name) > 32) {
      sendError(ws, "invalid display name (1-32 characters)");
      return;
    }

    if (this.joinedSockets().length >= maxPeers(this.env)) {
      sendError(ws, "room is full");
      ws.close(4002, "room is full");
      return;
    }

    attachment.joined = true;
    attachment.name = name;
    attachment.mic = typeof data.mic === "boolean" ? data.mic : true;
    attachment.cam = typeof data.cam === "boolean" ? data.cam : true;
    attachment.sharing =
      typeof data.sharing === "boolean" ? data.sharing : false;
    attachment.hand = typeof data.hand === "boolean" ? data.hand : false;
    ws.serializeAttachment(attachment);

    const self = this.peerInfo(attachment);
    if (!self) {
      sendError(ws, "failed to join room");
      return;
    }
    const peers = this.joinedSockets()
      .filter((socket) => socket !== ws)
      .map((socket) => this.peerInfo(this.attachment(socket)))
      .filter((peer): peer is PeerInfo => peer !== null)
      .sort((a, b) => a.id.localeCompare(b.id));

    sendJson(ws, {
      type: "joined",
      room,
      selfId: self.id,
      peers,
    });
    this.broadcast({ type: "peer-joined", peer: self }, ws);
  }

  private leave(ws: WebSocket): void {
    const attachment = this.attachment(ws);
    if (!attachment?.joined) return;

    attachment.joined = false;
    try {
      ws.serializeAttachment(attachment);
    } catch {
      /* socket already gone */
    }
    this.broadcast({ type: "peer-left", peerId: attachment.peerId }, ws);
  }

  // -------------------------------------------------------------------------
  // Signaling relay
  // -------------------------------------------------------------------------

  private handleSdp(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): void {
    const kind = data.type === "answer" ? "answer" : "offer";
    const to = typeof data.to === "string" ? data.to.trim() : "";
    if (to === "") {
      sendError(ws, `${kind} requires a destination peer id`);
      return;
    }
    if (to === attachment.peerId) {
      sendError(ws, `cannot send an ${kind} to yourself`);
      return;
    }
    const sdp = typeof data.sdp === "string" ? data.sdp : "";
    if (sdp.trim() === "") {
      sendError(ws, `${kind} sdp is empty`);
      return;
    }

    const target = this.findSocket(to);
    if (!target) {
      sendError(ws, `peer not found: ${to}`);
      return;
    }
    sendJson(target, {
      type: kind,
      from: attachment.peerId,
      fromName: attachment.name,
      sdp,
    });
  }

  private handleIce(
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): void {
    const to = typeof data.to === "string" ? data.to.trim() : "";
    const candidate = data.candidate;
    if (to === "" || to === attachment.peerId) return;
    if (!candidate || typeof candidate !== "object") return;

    const target = this.findSocket(to);
    if (!target) return;
    sendJson(target, {
      type: "ice",
      from: attachment.peerId,
      fromName: attachment.name,
      candidate,
    });
  }

  private handleChat(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): void {
    const text = typeof data.text === "string" ? data.text.trim() : "";
    if (text === "") return;
    if (runeLength(text) > CHAT_MAX_LENGTH) {
      sendError(ws, "chat message is too long");
      return;
    }

    this.broadcast({
      type: "chat",
      chat: {
        from: attachment.peerId,
        fromName: attachment.name,
        text,
        sentAt: Date.now(),
      },
    });
  }

  private handleReaction(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): void {
    const emoji = typeof data.emoji === "string" ? data.emoji.trim() : "";
    if (!emoji) return;
    if (!ALLOWED_REACTIONS.has(emoji)) {
      sendError(ws, "unsupported reaction");
      return;
    }

    // チャットと同じく送信者にもエコーし、全員の画面に表示する。
    this.broadcast({
      type: "reaction",
      reaction: {
        from: attachment.peerId,
        fromName: attachment.name,
        emoji,
        sentAt: Date.now(),
      },
    });
  }

  private handleState(
    ws: WebSocket,
    attachment: SocketAttachment,
    data: Record<string, unknown>,
  ): void {
    if (typeof data.mic === "boolean") attachment.mic = data.mic;
    if (typeof data.cam === "boolean") attachment.cam = data.cam;
    if (typeof data.sharing === "boolean") attachment.sharing = data.sharing;
    if (typeof data.hand === "boolean") attachment.hand = data.hand;
    ws.serializeAttachment(attachment);

    this.broadcast({ type: "peer-state", peer: this.peerInfo(attachment) }, ws);
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private takeRateLimit(
    ws: WebSocket,
    attachment: SocketAttachment,
  ): boolean {
    const now = Date.now();
    if (now - attachment.rateStart > RATE_WINDOW_MS) {
      attachment.rateStart = now;
      attachment.rateCount = 0;
    }
    attachment.rateCount += 1;
    ws.serializeAttachment(attachment);
    if (attachment.rateCount > RATE_MAX) {
      ws.close(4029, "rate-limited");
      return false;
    }
    return true;
  }

  private attachment(ws: WebSocket): SocketAttachment | null {
    try {
      return ws.deserializeAttachment() as SocketAttachment | null;
    } catch {
      return null;
    }
  }

  private peerInfo(attachment: SocketAttachment | null): PeerInfo | null {
    if (!attachment?.joined) return null;
    return {
      id: attachment.peerId,
      name: attachment.name,
      mic: attachment.mic,
      cam: attachment.cam,
      sharing: attachment.sharing,
      hand: attachment.hand,
    };
  }

  private joinedSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws.readyState !== 1) return false;
      return this.attachment(ws)?.joined === true;
    });
  }

  private findSocket(peerId: string): WebSocket | null {
    for (const ws of this.joinedSockets()) {
      if (this.attachment(ws)?.peerId === peerId) return ws;
    }
    return null;
  }

  private broadcast(message: unknown, except?: WebSocket): void {
    for (const ws of this.joinedSockets()) {
      if (ws === except) continue;
      sendJson(ws, message);
    }
  }
}
