package signaling

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"

	"github.com/peertalk/server/internal/config"
)

const (
	writeWait      = 5 * time.Second
	pongWait       = 60 * time.Second
	pingPeriod     = 25 * time.Second
	maxMessageSize = 64 * 1024 // SDP を含むため少し大きめ
)

var roomIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// wsClient は 1 本の WebSocket 接続を表します。
// Transport インターフェースを実装し、Peer からシグナリング送信に使われます。
type wsClient struct {
	conn *websocket.Conn
	hub  *Hub
	log  *slog.Logger

	cfg config.Config

	writeMu sync.Mutex
	closed  chan struct{}
	once    sync.Once

	peer *Peer
	room *Room
}

// NewWebSocketHandler は /ws 用の HTTP ハンドラを返します。
func NewWebSocketHandler(cfg config.Config, hub *Hub, log *slog.Logger) http.Handler {
	upgrader := websocket.Upgrader{
		ReadBufferSize:  4096,
		WriteBufferSize: 4096,
		CheckOrigin:     originChecker(cfg.AllowedOrigins),
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			log.Debug("websocket upgrade failed", "err", err)
			return
		}

		c := &wsClient{
			conn:   conn,
			hub:    hub,
			log:    log,
			cfg:    cfg,
			closed: make(chan struct{}),
		}
		c.run()
	})
}

func originChecker(allowed []string) func(*http.Request) bool {
	allowAll := false
	set := make(map[string]struct{}, len(allowed))
	for _, o := range allowed {
		if o == "*" {
			allowAll = true
			continue
		}
		set[strings.ToLower(o)] = struct{}{}
	}

	return func(r *http.Request) bool {
		origin := r.Header.Get("Origin")
		if origin == "" {
			return true // ブラウザ以外 (CLI / テスト) は Origin を送らない
		}
		if allowAll {
			return true
		}
		_, ok := set[strings.ToLower(origin)]
		return ok
	}
}

// Send は JSON メッセージを書き込みます。gorilla/websocket は同時書き込みに
// 対応していないため mutex で直列化します。
func (c *wsClient) Send(msg Outbound) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	select {
	case <-c.closed:
		return errPeerClosed
	default:
	}

	if err := c.conn.SetWriteDeadline(time.Now().Add(writeWait)); err != nil {
		return err
	}
	return c.conn.WriteJSON(msg)
}

// Close は WebSocket を閉じます。Peer.Close からも呼ばれます。
func (c *wsClient) Close() error {
	var err error
	c.once.Do(func() {
		close(c.closed)
		err = c.conn.Close()
	})
	return err
}

func (c *wsClient) sendError(message string) {
	if err := c.Send(Outbound{Type: TypeError, Message: message}); err != nil {
		c.log.Debug("failed to send error message", "err", err)
	}
}

func (c *wsClient) run() {
	defer c.cleanup()

	c.conn.SetReadLimit(maxMessageSize)
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	go c.pingLoop()

	for {
		var msg Inbound
		if err := c.conn.ReadJSON(&msg); err != nil {
			c.log.Debug("websocket read finished", "err", err)
			return
		}
		_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
		c.handle(msg)
	}
}

func (c *wsClient) pingLoop() {
	ticker := time.NewTicker(pingPeriod)
	defer ticker.Stop()

	for {
		select {
		case <-c.closed:
			return
		case <-ticker.C:
			deadline := time.Now().Add(writeWait)
			if err := c.conn.WriteControl(websocket.PingMessage, nil, deadline); err != nil {
				return
			}
		}
	}
}

func (c *wsClient) cleanup() {
	if c.peer != nil {
		c.hub.Leave(c.peer)
	}
	_ = c.Close()
}

func (c *wsClient) handle(msg Inbound) {
	switch msg.Type {
	case TypeJoin:
		c.handleJoin(msg)
	case TypeOffer:
		c.handleOffer(msg)
	case TypeAnswer:
		c.handleAnswer(msg)
	case TypeICE:
		c.handleICE(msg)
	case TypeChat:
		c.handleChat(msg)
	case TypeReaction:
		c.handleReaction(msg)
	case TypeState:
		c.handleState(msg)
	default:
		c.sendError("unknown message type: " + msg.Type)
	}
}

func (c *wsClient) handleJoin(msg Inbound) {
	if c.peer != nil {
		c.sendError("already joined a room")
		return
	}

	roomID := strings.TrimSpace(msg.Room)
	if !roomIDPattern.MatchString(roomID) {
		c.sendError("invalid room id (1-64 chars: a-z A-Z 0-9 _ -)")
		return
	}

	name := strings.TrimSpace(msg.Name)
	if name == "" || utf8.RuneCountInString(name) > 32 {
		c.sendError("invalid display name (1-32 characters)")
		return
	}

	p := newPeer(newPeerID(), name, c)
	p.SetState(msg.Mic, msg.Cam, msg.Sharing, msg.Hand)

	r, err := c.hub.Join(roomID, p)
	if err != nil {
		if errors.Is(err, ErrRoomFull) {
			c.sendError("room is full")
		} else {
			c.log.Error("failed to join room", "err", err)
			c.sendError("failed to join room")
		}
		p.Close()
		return
	}

	c.peer = p
	c.room = r

	// 既存参加者を返す (自分は除く)。新規参加者はこの一覧に対して offer を出す。
	peers := make([]PeerInfo, 0, len(r.snapshot()))
	for _, info := range r.peerInfos() {
		if info.ID != p.ID {
			peers = append(peers, info)
		}
	}
	if err := p.Send(Outbound{
		Type:   TypeJoined,
		Room:   roomID,
		SelfID: p.ID,
		Peers:  peers,
	}); err != nil {
		c.log.Debug("failed to send joined", "err", err)
		return
	}

	// 既存参加者へ新規参加者を通知する。
	info := p.info()
	r.broadcast(Outbound{Type: TypePeerJoined, Peer: &info}, p.ID)
}

// handleOffer はクライアントから届いた SDP offer を宛先参加者へ中継します。
// サーバーは SDP を解釈しません。
func (c *wsClient) handleOffer(msg Inbound) {
	if c.peer == nil || c.room == nil {
		c.sendError("join a room before sending an offer")
		return
	}
	to := strings.TrimSpace(msg.To)
	if to == "" {
		c.sendError("offer requires a destination peer id")
		return
	}
	if to == c.peer.ID {
		c.sendError("cannot send an offer to yourself")
		return
	}
	if strings.TrimSpace(msg.SDP) == "" {
		c.sendError("offer sdp is empty")
		return
	}

	c.relay(msg.To, Outbound{Type: TypeOffer, SDP: msg.SDP}, "offer")
}

// handleAnswer はクライアントから届いた SDP answer を宛先参加者へ中継します。
func (c *wsClient) handleAnswer(msg Inbound) {
	if c.peer == nil || c.room == nil {
		c.sendError("join a room before sending an answer")
		return
	}
	to := strings.TrimSpace(msg.To)
	if to == "" {
		c.sendError("answer requires a destination peer id")
		return
	}
	if to == c.peer.ID {
		c.sendError("cannot send an answer to yourself")
		return
	}
	if strings.TrimSpace(msg.SDP) == "" {
		c.sendError("answer sdp is empty")
		return
	}

	c.relay(msg.To, Outbound{Type: TypeAnswer, SDP: msg.SDP}, "answer")
}

// handleICE は ICE candidate を宛先参加者へ中継します。
// 内容は解釈せず、RTCIceCandidateInit 互換の JSON をそのまま渡します。
func (c *wsClient) handleICE(msg Inbound) {
	if c.peer == nil || c.room == nil {
		return // 入室前の candidate は無視
	}
	to := strings.TrimSpace(msg.To)
	if to == "" || msg.Candidate == nil {
		return
	}
	if to == c.peer.ID {
		return
	}

	c.relay(to, Outbound{Type: TypeICE, Candidate: msg.Candidate}, "ice")
}

// relay は 1 対 1 メッセージを中継し、宛先不在をエラーとして返します。
func (c *wsClient) relay(to string, msg Outbound, kind string) {
	err := c.room.relay(c.peer, to, msg)
	switch {
	case err == nil:
		return
	case errors.Is(err, ErrPeerNotFound):
		c.sendError("peer not found: " + to)
	case errors.Is(err, errPeerClosed):
		// 宛先が同時に退出した場合は無視してよい。
	default:
		c.log.Debug("failed to relay signaling message", "kind", kind, "to", to, "err", err)
	}
}

func (c *wsClient) handleChat(msg Inbound) {
	if c.peer == nil || c.room == nil {
		c.sendError("join a room before sending a chat message")
		return
	}

	text := strings.TrimSpace(msg.Text)
	if text == "" {
		return
	}
	if utf8.RuneCountInString(text) > c.cfg.ChatMaxLength {
		c.sendError("chat message is too long")
		return
	}

	info := c.peer.info()
	c.room.broadcast(Outbound{
		Type: TypeChat,
		Chat: newChatEvent(info.ID, info.Name, text),
	}, "")
}

func (c *wsClient) handleReaction(msg Inbound) {
	if c.peer == nil || c.room == nil {
		c.sendError("join a room before sending a reaction")
		return
	}

	emoji := strings.TrimSpace(msg.Emoji)
	if emoji == "" {
		return
	}
	if !isAllowedReaction(emoji) {
		c.sendError("unsupported reaction")
		return
	}

	info := c.peer.info()
	c.room.broadcast(Outbound{
		Type:     TypeReaction,
		Reaction: newReactionEvent(info.ID, info.Name, emoji),
	}, "")
}

func (c *wsClient) handleState(msg Inbound) {
	if c.peer == nil || c.room == nil {
		return
	}
	info := c.peer.SetState(msg.Mic, msg.Cam, msg.Sharing, msg.Hand)
	c.room.broadcast(Outbound{Type: TypePeerState, Peer: &info}, c.peer.ID)
}

func newPeerID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		// crypto/rand が失敗するのは極めて異常。時刻ベースのフォールバック。
		return hex.EncodeToString([]byte(time.Now().Format("150405.000000")))
	}
	return hex.EncodeToString(b)
}
