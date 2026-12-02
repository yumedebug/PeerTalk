// サーバー (server/internal/signaling/messages.go) と共有するワイヤプロトコル型。

export interface PeerInfo {
  id: string;
  name: string;
  mic: boolean;
  cam: boolean;
  sharing: boolean;
  /** 挙手中かどうか。 */
  hand: boolean;
}

/** RTCIceCandidate.toJSON() / RTCIceCandidateInit と互換の JSON。 */
export interface IceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface ChatEvent {
  from: string;
  fromName: string;
  text: string;
  sentAt: number;
}

// ---------------------------------------------------------------------------
// クライアント → サーバー
// ---------------------------------------------------------------------------

export interface JoinMessage {
  type: "join";
  room: string;
  name: string;
  mic: boolean;
  cam: boolean;
  sharing: boolean;
  hand: boolean;
}

export interface OfferMessage {
  type: "offer";
  to: string;
  sdp: string;
}

export interface AnswerMessage {
  type: "answer";
  to: string;
  sdp: string;
}

export interface IceMessage {
  type: "ice";
  to: string;
  candidate: IceCandidatePayload;
}

export interface ChatMessage {
  type: "chat";
  text: string;
}

export interface StateMessage {
  type: "state";
  mic?: boolean;
  cam?: boolean;
  sharing?: boolean;
  hand?: boolean;
}

export interface ReactionMessage {
  type: "reaction";
  emoji: string;
}

export type ClientMessage =
  | JoinMessage
  | OfferMessage
  | AnswerMessage
  | IceMessage
  | ChatMessage
  | StateMessage
  | ReactionMessage;

// ---------------------------------------------------------------------------
// サーバー → クライアント
// ---------------------------------------------------------------------------

export interface JoinedMessage {
  type: "joined";
  room: string;
  selfId: string;
  peers: PeerInfo[] | null;
}

export interface PeerJoinedMessage {
  type: "peer-joined";
  peer: PeerInfo;
}

export interface PeerLeftMessage {
  type: "peer-left";
  peerId: string;
}

export interface PeerStateMessage {
  type: "peer-state";
  peer: PeerInfo;
}

export interface ServerOfferMessage {
  type: "offer";
  from: string;
  fromName: string;
  sdp: string;
}

export interface ServerAnswerMessage {
  type: "answer";
  from: string;
  fromName: string;
  sdp: string;
}

export interface ServerIceMessage {
  type: "ice";
  from: string;
  fromName: string;
  candidate: IceCandidatePayload;
}

export interface ServerChatMessage {
  type: "chat";
  chat: ChatEvent;
}

export interface ReactionEvent {
  from: string;
  fromName: string;
  emoji: string;
  sentAt: number;
}

export interface ServerReactionMessage {
  type: "reaction";
  reaction: ReactionEvent;
}

export interface ServerErrorMessage {
  type: "error";
  message: string;
}

export type ServerMessage =
  | JoinedMessage
  | PeerJoinedMessage
  | PeerLeftMessage
  | PeerStateMessage
  | ServerOfferMessage
  | ServerAnswerMessage
  | ServerIceMessage
  | ServerChatMessage
  | ServerReactionMessage
  | ServerErrorMessage;
