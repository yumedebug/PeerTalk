package signaling

import (
	"time"

	"github.com/pion/webrtc/v4"
)

// WebSocket でやり取りするメッセージ種別。
// クライアント → サーバーとサーバー → クライアントで同じ文字列を使います。
const (
	TypeJoin       = "join"        // client -> server: 入室
	TypeJoined     = "joined"      // server -> client: 入室結果 + 既存参加者
	TypeOffer      = "offer"       // 双方向: SDP offer
	TypeAnswer     = "answer"      // 双方向: SDP answer
	TypeICE        = "ice"         // 双方向: ICE candidate
	TypeChat       = "chat"        // 双方向: チャット
	TypeState      = "state"       // client -> server: ミュート等の状態更新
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

	// offer / answer
	SDP string `json:"sdp,omitempty"`

	// ice
	Candidate *webrtc.ICECandidateInit `json:"candidate,omitempty"`

	// chat
	Text string `json:"text,omitempty"`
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

	SDP       string                   `json:"sdp,omitempty"`
	Candidate *webrtc.ICECandidateInit `json:"candidate,omitempty"`
	Chat      *ChatEvent               `json:"chat,omitempty"`
	Message   string                   `json:"message,omitempty"`
}

// PeerInfo は UI 表示に必要な参加者の公開情報です。
type PeerInfo struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Mic     bool   `json:"mic"`
	Cam     bool   `json:"cam"`
	Sharing bool   `json:"sharing"`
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
