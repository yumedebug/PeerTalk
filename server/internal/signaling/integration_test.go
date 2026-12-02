package signaling

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"github.com/peertalk/server/internal/config"
)

// このファイルは P2P メッシュ用シグナリングサーバーの結合テストです。
// ブラウザの代わりに WebSocket クライアントを使い、
// 入退室・offer/answer/ICE の中継・チャット・定員を検証します。

func testConfig() config.Config {
	return config.Config{
		Addr:            ":0",
		AllowedOrigins:  []string{"*"},
		ICEURLs:         nil, // シグナリングのみなので ICE 設定は不要
		MaxPeersPerRoom: 4,
		ChatMaxLength:   2000,
		ShutdownTimeout: time.Second,
	}
}

func newTestServer(t *testing.T, cfg config.Config) (*httptest.Server, *Hub) {
	t.Helper()

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	hub := NewHub(cfg, log)

	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocketHandler(cfg, hub, log))
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	return ts, hub
}

type testClient struct {
	t    *testing.T
	conn *websocket.Conn
	id   string

	// joined は入室時に受け取った joined メッセージ (既存参加者一覧を含む)。
	joined Outbound

	sendMu sync.Mutex

	joinedCh     chan Outbound
	peerJoinedCh chan Outbound
	peerLeftCh   chan string
	peerStateCh  chan *PeerInfo
	chatCh       chan *ChatEvent
	reactionCh   chan *ReactionEvent
	offerCh      chan Outbound
	answerCh     chan Outbound
	iceCh        chan Outbound
	errCh        chan string
}

func newTestClient(t *testing.T, ts *httptest.Server, room, name string) *testClient {
	t.Helper()

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial websocket: %v", err)
	}

	c := &testClient{
		t:            t,
		conn:         conn,
		joinedCh:     make(chan Outbound, 8),
		peerJoinedCh: make(chan Outbound, 8),
		peerLeftCh:   make(chan string, 8),
		peerStateCh:  make(chan *PeerInfo, 8),
		chatCh:       make(chan *ChatEvent, 16),
		reactionCh:   make(chan *ReactionEvent, 16),
		offerCh:      make(chan Outbound, 8),
		answerCh:     make(chan Outbound, 8),
		iceCh:        make(chan Outbound, 8),
		errCh:        make(chan string, 8),
	}

	go c.readLoop()

	if err := c.send(Inbound{
		Type: TypeJoin,
		Room: room,
		Name: name,
		Mic:  boolPtr(true),
		Cam:  boolPtr(true),
	}); err != nil {
		t.Fatalf("send join: %v", err)
	}

	select {
	case msg := <-c.joinedCh:
		c.id = msg.SelfID
		c.joined = msg
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for joined")
	}

	t.Cleanup(func() {
		_ = conn.Close()
	})

	return c
}

func boolPtr(v bool) *bool { return &v }

func (c *testClient) send(msg Inbound) error {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return c.conn.WriteJSON(msg)
}

func (c *testClient) readLoop() {
	for {
		_, data, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		var msg Outbound
		if err := json.Unmarshal(data, &msg); err != nil {
			c.t.Logf("unmarshal server message: %v", err)
			continue
		}

		switch msg.Type {
		case TypeJoined:
			c.joinedCh <- msg
		case TypePeerJoined:
			c.peerJoinedCh <- msg
		case TypePeerLeft:
			c.peerLeftCh <- msg.PeerID
		case TypePeerState:
			if msg.Peer != nil {
				c.peerStateCh <- msg.Peer
			}
		case TypeChat:
			if msg.Chat != nil {
				c.chatCh <- msg.Chat
			}
		case TypeReaction:
			if msg.Reaction != nil {
				c.reactionCh <- msg.Reaction
			}
		case TypeOffer:
			c.offerCh <- msg
		case TypeAnswer:
			c.answerCh <- msg
		case TypeICE:
			c.iceCh <- msg
		case TypeError:
			c.errCh <- msg.Message
		}
	}
}

func (c *testClient) waitJoined(t *testing.T) Outbound {
	t.Helper()
	select {
	case msg := <-c.joinedCh:
		return msg
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for joined")
		return Outbound{}
	}
}

func (c *testClient) waitPeerJoined(t *testing.T) Outbound {
	t.Helper()
	select {
	case msg := <-c.peerJoinedCh:
		return msg
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for peer-joined")
		return Outbound{}
	}
}

func (c *testClient) waitError(t *testing.T) string {
	t.Helper()
	select {
	case msg := <-c.errCh:
		return msg
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for error")
		return ""
	}
}

// TestJoinPresenceChatAndLeave は入室・在室通知・チャット・退出通知を検証します。
func TestJoinPresenceChatAndLeave(t *testing.T) {
	cfg := testConfig()
	ts, hub := newTestServer(t, cfg)

	alice := newTestClient(t, ts, "test", "alice")
	bob := newTestClient(t, ts, "test", "bob")

	// alice には bob の入室が通知される。
	evt := alice.waitPeerJoined(t)
	if evt.Peer == nil || evt.Peer.ID != bob.id || evt.Peer.Name != "bob" {
		t.Fatalf("unexpected peer-joined: %+v", evt.Peer)
	}

	// bob の joined には alice が含まれる。
	if len(bob.joined.Peers) != 1 || bob.joined.Peers[0].ID != alice.id {
		t.Fatalf("unexpected joined peers for bob: %+v", bob.joined.Peers)
	}

	// チャットは送信者を含む全員へ配信される。
	if err := alice.send(Inbound{Type: TypeChat, Text: "hello"}); err != nil {
		t.Fatalf("send chat: %v", err)
	}
	for name, c := range map[string]*testClient{"alice": alice, "bob": bob} {
		select {
		case chat := <-c.chatCh:
			if chat.Text != "hello" || chat.FromName != "alice" || chat.From != alice.id {
				t.Errorf("%s: unexpected chat event: %+v", name, chat)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("%s: timed out waiting for chat", name)
		}
	}

	// 状態更新は送信者以外へ配信される。
	if err := alice.send(Inbound{
		Type: TypeState,
		Mic:  boolPtr(false),
		Hand: boolPtr(true),
	}); err != nil {
		t.Fatalf("send state: %v", err)
	}
	select {
	case info := <-bob.peerStateCh:
		if info.ID != alice.id || info.Mic || !info.Hand {
			t.Errorf("unexpected peer-state: %+v", info)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for peer-state")
	}

	// リアクションは送信者を含む全員へエコーされる。
	if err := alice.send(Inbound{Type: TypeReaction, Emoji: "👍"}); err != nil {
		t.Fatalf("send reaction: %v", err)
	}
	for name, c := range map[string]*testClient{"alice": alice, "bob": bob} {
		select {
		case reaction := <-c.reactionCh:
			if reaction.From != alice.id || reaction.FromName != "alice" ||
				reaction.Emoji != "👍" {
				t.Errorf("%s: unexpected reaction: %+v", name, reaction)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("%s: timed out waiting for reaction", name)
		}
	}

	// 許可リスト外のリアクションは拒否される。
	if err := alice.send(Inbound{Type: TypeReaction, Emoji: "🚀"}); err != nil {
		t.Fatalf("send unsupported reaction: %v", err)
	}
	if msg := alice.waitError(t); !strings.Contains(msg, "unsupported reaction") {
		t.Errorf("unexpected error for unsupported reaction: %q", msg)
	}

	// 切断すると peer-left が届く。
	_ = alice.conn.Close()
	select {
	case id := <-bob.peerLeftCh:
		if id != alice.id {
			t.Errorf("peer-left id = %q, want %q", id, alice.id)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for peer-left")
	}

	rooms, peers := hub.Stats()
	if rooms != 1 || peers != 1 {
		t.Errorf("stats = rooms %d peers %d, want 1/1", rooms, peers)
	}
}

// TestSignalingRelay は offer / answer / ICE が宛先参加者だけに中継されることを検証します。
func TestSignalingRelay(t *testing.T) {
	ts, _ := newTestServer(t, testConfig())

	alice := newTestClient(t, ts, "test", "alice")
	bob := newTestClient(t, ts, "test", "bob")
	alice.waitPeerJoined(t)

	// alice -> bob の offer
	offerSDP := "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n"
	if err := alice.send(Inbound{Type: TypeOffer, To: bob.id, SDP: offerSDP}); err != nil {
		t.Fatalf("send offer: %v", err)
	}
	select {
	case msg := <-bob.offerCh:
		if msg.From != alice.id || msg.FromName != "alice" || msg.SDP != offerSDP {
			t.Errorf("unexpected relayed offer: %+v", msg)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for offer")
	}

	// bob -> alice の answer
	answerSDP := "v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\n"
	if err := bob.send(Inbound{Type: TypeAnswer, To: alice.id, SDP: answerSDP}); err != nil {
		t.Fatalf("send answer: %v", err)
	}
	select {
	case msg := <-alice.answerCh:
		if msg.From != bob.id || msg.FromName != "bob" || msg.SDP != answerSDP {
			t.Errorf("unexpected relayed answer: %+v", msg)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for answer")
	}

	// ICE candidate は内容を保ったまま中継される。
	mid := "0"
	idx := uint16(0)
	candidate := &ICECandidate{
		Candidate:     "candidate:1 1 UDP 2122260223 192.0.2.1 50000 typ host",
		SDPMid:        &mid,
		SDPMLineIndex: &idx,
	}
	if err := bob.send(Inbound{Type: TypeICE, To: alice.id, Candidate: candidate}); err != nil {
		t.Fatalf("send ICE: %v", err)
	}
	select {
	case msg := <-alice.iceCh:
		if msg.From != bob.id || msg.Candidate == nil || msg.Candidate.Candidate != candidate.Candidate {
			t.Errorf("unexpected relayed ICE: %+v", msg)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for ICE")
	}

	// 宛先が存在しない場合はエラーを返し、接続は維持する。
	if err := alice.send(Inbound{Type: TypeOffer, To: "deadbeef", SDP: offerSDP}); err != nil {
		t.Fatalf("send offer to unknown peer: %v", err)
	}
	if msg := alice.waitError(t); !strings.Contains(msg, "peer not found") {
		t.Errorf("unexpected error for unknown destination: %q", msg)
	}

	// エラー後も通常のチャットは使える。
	if err := alice.send(Inbound{Type: TypeChat, Text: "still here"}); err != nil {
		t.Fatalf("send chat after error: %v", err)
	}
	select {
	case chat := <-bob.chatCh:
		if chat.Text != "still here" {
			t.Errorf("unexpected chat: %+v", chat)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for chat after relay error")
	}
}

// TestRoomCapacity は定員を超えた入室が拒否されることを検証します。
func TestRoomCapacity(t *testing.T) {
	cfg := testConfig()
	cfg.MaxPeersPerRoom = 2
	ts, _ := newTestServer(t, cfg)

	_ = newTestClient(t, ts, "test", "a")
	_ = newTestClient(t, ts, "test", "b")

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	if err := conn.WriteJSON(Inbound{Type: TypeJoin, Room: "test", Name: "c"}); err != nil {
		t.Fatalf("send join: %v", err)
	}

	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		var msg Outbound
		if err := conn.ReadJSON(&msg); err != nil {
			t.Fatalf("expected error message before close, got %v", err)
		}
		if msg.Type == TypeError {
			if msg.Message != "room is full" {
				t.Errorf("unexpected error: %q", msg.Message)
			}
			return
		}
	}
}

// TestSignalingRequiresJoin は入室前のシグナリングが拒否されることを検証します。
func TestSignalingRequiresJoin(t *testing.T) {
	ts, _ := newTestServer(t, testConfig())

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()

	if err := conn.WriteJSON(Inbound{Type: TypeOffer, To: "x", SDP: "v=0"}); err != nil {
		t.Fatalf("send offer: %v", err)
	}

	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	var msg Outbound
	if err := conn.ReadJSON(&msg); err != nil {
		t.Fatalf("read error message: %v", err)
	}
	if msg.Type != TypeError || !strings.Contains(msg.Message, "join a room") {
		t.Errorf("unexpected message: %+v", msg)
	}
}

// TestJoinValidation は会議室 ID と表示名の検証を確認します。
func TestJoinValidation(t *testing.T) {
	ts, _ := newTestServer(t, testConfig())
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"

	cases := []struct {
		name string
		msg  Inbound
		want string
	}{
		{"bad room", Inbound{Type: TypeJoin, Room: "bad room!", Name: "a"}, "invalid room id"},
		{"empty name", Inbound{Type: TypeJoin, Room: "ok", Name: "  "}, "invalid display name"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
			if err != nil {
				t.Fatalf("dial: %v", err)
			}
			defer conn.Close()

			if err := conn.WriteJSON(tc.msg); err != nil {
				t.Fatalf("send join: %v", err)
			}
			_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
			var got Outbound
			if err := conn.ReadJSON(&got); err != nil {
				t.Fatalf("read: %v", err)
			}
			if got.Type != TypeError || !strings.Contains(got.Message, tc.want) {
				t.Errorf("unexpected message: %+v", got)
			}
		})
	}
}
