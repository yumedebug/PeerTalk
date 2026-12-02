package signaling

import (
	"time"
)

// WebSocket でやり取りするメッセージ種別。
// P2P メッシュ構成のため、offer / answer / ICE は参加者間で中継されます。
const (
	TypeJoin       = "join"        // client -> server: 入室
	TypeJoined     = "joined"      // server -> client: 入室結果 + 既存参加者
	TypeOffer      = "offer"       // client -> server -> client: SDP offer
	TypeAnswer     = "answer"      // client -> server -> client: SDP answer
	TypeICE        = "ice"         // client -> server -> client: ICE candidate
	TypeChat       = "chat"        // 双方向: チャット
	TypeReaction   = "reaction"    // 双方向: リアクション (絵文字)
	TypeState      = "state"       // client -> server: ミュート・挙手等の状態更新
	TypePeerJoined = "peer-joined" // server -> client: 参加者追加
	TypePeerLeft   = "peer-left"   // server -> client: 参加者退出
	TypePeerState  = "peer-state"  // server -> client: 参加者状態更新
	TypeError      = "error"       // server -> client: エラー
)

// Inbound はクライアントから受信するメッセージです。
type Inbound struct {
	Type string `json:"type"`

	// join
	Room    string `json:"room,omitempty"`
	Name    string `json:"name,omitempty"`
	Mic     *bool  `json:"mic,omitempty"`
	Cam     *bool  `json:"cam,omitempty"`
	Sharing *bool  `json:"sharing,omitempty"`
	Hand    *bool  `json:"hand,omitempty"`

	// offer / answer / ice の宛先 peer ID
	To string `json:"to,omitempty"`

	// offer / answer
	SDP string `json:"sdp,omitempty"`

	// ice
	Candidate *ICECandidate `json:"candidate,omitempty"`

	// chat
	Text string `json:"text,omitempty"`

	// reaction
	Emoji string `json:"emoji,omitempty"`
}

// Outbound はサーバーから送信するメッセージです。
// メッセージ種別ごとに必要なフィールドだけを設定します。
type Outbound struct {
	Type string `json:"type"`

	Room   string     `json:"room,omitempty"`
	SelfID string     `json:"selfId,omitempty"`
	Peers  []PeerInfo `json:"peers,omitempty"`
	Peer   *PeerInfo  `json:"peer,omitempty"`
	PeerID string     `json:"peerId,omitempty"`

	// offer / answer / ice の送信元
	From     string `json:"from,omitempty"`
	FromName string `json:"fromName,omitempty"`

	SDP       string         `json:"sdp,omitempty"`
	Candidate *ICECandidate  `json:"candidate,omitempty"`
	Chat      *ChatEvent     `json:"chat,omitempty"`
	Reaction  *ReactionEvent `json:"reaction,omitempty"`
	Message   string         `json:"message,omitempty"`
}

// ICECandidate は RTCIceCandidateInit と互換の JSON です。
// サーバーは内容を解釈せず、そのまま宛先へ中継します。
type ICECandidate struct {
	Candidate        string  `json:"candidate"`
	SDPMid           *string `json:"sdpMid,omitempty"`
	SDPMLineIndex    *uint16 `json:"sdpMLineIndex,omitempty"`
	UsernameFragment *string `json:"usernameFragment,omitempty"`
}

// PeerInfo は UI 表示に必要な参加者の公開情報です。
type PeerInfo struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Mic     bool   `json:"mic"`
	Cam     bool   `json:"cam"`
	Sharing bool   `json:"sharing"`
	Hand    bool   `json:"hand"`
}

// ChatEvent はチャット 1 件分のイベントです。
type ChatEvent struct {
	From     string `json:"from"`
	FromName string `json:"fromName"`
	Text     string `json:"text"`
	SentAt   int64  `json:"sentAt"` // Unix ミリ秒
}

func newChatEvent(from, fromName, text string) *ChatEvent {
	return &ChatEvent{
		From:     from,
		FromName: fromName,
		Text:     text,
		SentAt:   time.Now().UnixMilli(),
	}
}

// ReactionEvent はリアクション 1 件分のイベントです。
// チャットと違い保存せず、クライアント側で短時間だけ表示します。
type ReactionEvent struct {
	From     string `json:"from"`
	FromName string `json:"fromName"`
	Emoji    string `json:"emoji"`
	SentAt   int64  `json:"sentAt"`
}

func newReactionEvent(from, fromName, emoji string) *ReactionEvent {
	return &ReactionEvent{
		From:     from,
		FromName: fromName,
		Emoji:    emoji,
		SentAt:   time.Now().UnixMilli(),
	}
}

// 許可するリアクション。Workers 版 (web/worker/index.ts) と揃えること。
var allowedReactions = map[string]struct{}{
	"👍": {}, "🎉": {}, "👏": {}, "❤️": {},
	"😂": {}, "😮": {}, "🙌": {}, "🔥": {},
}

func isAllowedReaction(emoji string) bool {
	_, ok := allowedReactions[emoji]
	return ok
}
