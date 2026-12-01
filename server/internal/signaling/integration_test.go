package signaling

import (
	"bytes"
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
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"

	"github.com/peertalk/server/internal/config"
)

// このファイルは WebSocket シグナリングと SFU 転送の結合テストです。
// ブラウザの代わりに Pion クライアントを使い、実際に RTP が届くところまで検証します。

func testConfig() config.Config {
	return config.Config{
		Addr:            ":0",
		AllowedOrigins:  []string{"*"},
		ICEURLs:         nil, // ローカルホストのみなので STUN 不要
		MaxPeersPerRoom: 4,
		ChatMaxLength:   2000,
		ShutdownTimeout: time.Second,
	}
}

func newTestServer(t *testing.T) (*httptest.Server, *Hub) {
	t.Helper()

	cfg := testConfig()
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
	pc   *webrtc.PeerConnection

	sendMu sync.Mutex

	joinedCh chan Outbound
	tracksCh chan *webrtc.TrackRemote
	chatCh   chan *ChatEvent
	leftCh   chan string
	errCh    chan string

	// read loop 専用。SDP / ICE の適用順を守る。
	remoteSet  bool
	pendingICE []webrtc.ICECandidateInit

	video *webrtc.TrackLocalStaticRTP
	id    string
}

func newTestClient(t *testing.T, ts *httptest.Server, name string, publishVideo bool) *testClient {
	t.Helper()

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial websocket: %v", err)
	}

	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatalf("create peer connection: %v", err)
	}

	c := &testClient{
		t:        t,
		conn:     conn,
		pc:       pc,
		joinedCh: make(chan Outbound, 4),
		tracksCh: make(chan *webrtc.TrackRemote, 8),
		chatCh:   make(chan *ChatEvent, 16),
		leftCh:   make(chan string, 4),
		errCh:    make(chan string, 4),
	}

	pc.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		select {
		case c.tracksCh <- track:
		default:
		}
	})

	pc.OnICECandidate(func(candidate *webrtc.ICECandidate) {
		if candidate == nil {
			return
		}
		init := candidate.ToJSON()
		if err := c.send(Inbound{Type: TypeICE, Candidate: &init}); err != nil {
			t.Logf("send ICE: %v", err)
		}
	})

	go c.readLoop()

	if err := c.send(Inbound{
		Type: TypeJoin,
		Room: "test",
		Name: name,
		Mic:  boolPtr(true),
		Cam:  boolPtr(true),
	}); err != nil {
		t.Fatalf("send join: %v", err)
	}

	select {
	case msg := <-c.joinedCh:
		c.id = msg.SelfID
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for joined")
	}

	if publishVideo {
		video, err := webrtc.NewTrackLocalStaticRTP(
			webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000},
			"video", "test",
		)
		if err != nil {
			t.Fatalf("create video track: %v", err)
		}
		if _, err := pc.AddTrack(video); err != nil {
			t.Fatalf("add video track: %v", err)
		}
		c.video = video
	} else {
		// 受信専用でも m-line が必要なため recvonly transceiver を 1 本用意する。
		if _, err := pc.AddTransceiverFromKind(
			webrtc.RTPCodecTypeVideo,
			webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly},
		); err != nil {
			t.Fatalf("add recvonly transceiver: %v", err)
		}
	}

	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatalf("create offer: %v", err)
	}
	if err := pc.SetLocalDescription(offer); err != nil {
		t.Fatalf("set local offer: %v", err)
	}
	if err := c.send(Inbound{Type: TypeOffer, SDP: offer.SDP}); err != nil {
		t.Fatalf("send offer: %v", err)
	}

	t.Cleanup(func() {
		_ = pc.Close()
		_ = conn.Close()
	})

	return c
}

func boolPtr(v bool) *bool { return &v }

// waitForPublishedTracks はサーバー側で配信トラックが登録されるまで待ちます。
// 「後から入室した参加者」の経路を確実にテストするために使います。
func waitForPublishedTracks(t *testing.T, hub *Hub, want int) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		hub.mu.Lock()
		rooms := make([]*Room, 0, len(hub.rooms))
		for _, r := range hub.rooms {
			rooms = append(rooms, r)
		}
		hub.mu.Unlock()

		count := 0
		for _, r := range rooms {
			for _, p := range r.snapshot() {
				count += len(p.publicationsSnapshot())
			}
		}
		if count >= want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %d published tracks (got %d)", want, count)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (c *testClient) flushPendingICE() {
	for _, candidate := range c.pendingICE {
		if err := c.pc.AddICECandidate(candidate); err != nil {
			c.t.Logf("client add pending ICE: %v", err)
		}
	}
	c.pendingICE = nil
}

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
		case TypeOffer:
			if err := c.pc.SetRemoteDescription(webrtc.SessionDescription{
				Type: webrtc.SDPTypeOffer, SDP: msg.SDP,
			}); err != nil {
				c.t.Errorf("client set remote offer: %v", err)
				return
			}
			c.remoteSet = true
			c.flushPendingICE()

			answer, err := c.pc.CreateAnswer(nil)
			if err != nil {
				c.t.Errorf("client create answer: %v", err)
				return
			}
			if err := c.pc.SetLocalDescription(answer); err != nil {
				c.t.Errorf("client set local answer: %v", err)
				return
			}
			if err := c.send(Inbound{Type: TypeAnswer, SDP: answer.SDP}); err != nil {
				c.t.Logf("client send answer: %v", err)
			}
		case TypeAnswer:
			if err := c.pc.SetRemoteDescription(webrtc.SessionDescription{
				Type: webrtc.SDPTypeAnswer, SDP: msg.SDP,
			}); err != nil {
				c.t.Errorf("client set remote answer: %v", err)
				return
			}
			c.remoteSet = true
			c.flushPendingICE()
		case TypeICE:
			if msg.Candidate == nil {
				continue
			}
			if !c.remoteSet {
				c.pendingICE = append(c.pendingICE, *msg.Candidate)
				continue
			}
			if err := c.pc.AddICECandidate(*msg.Candidate); err != nil {
				c.t.Logf("client add ICE: %v", err)
			}
		case TypeChat:
			if msg.Chat != nil {
				c.chatCh <- msg.Chat
			}
		case TypePeerLeft:
			c.leftCh <- msg.PeerID
		case TypeError:
			c.errCh <- msg.Message
		}
	}
}

func (c *testClient) writeVideo(t *testing.T, stop <-chan struct{}) {
	t.Helper()
	if c.video == nil {
		t.Fatal("writeVideo called on non-publisher")
	}

	go func() {
		ticker := time.NewTicker(20 * time.Millisecond)
		defer ticker.Stop()

		var seq uint16
		var ts uint32
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				pkt := &rtp.Packet{
					Header: rtp.Header{
						Version:        2,
						PayloadType:    96,
						SequenceNumber: seq,
						Timestamp:      ts,
					},
					Payload: []byte{0x90, 0x00, 0x00, 0x01, 0xde, 0xad, 0xbe, 0xef},
				}
				_ = c.video.WriteRTP(pkt) // binding 前は破棄されるが、接続後に流れ始める
				seq++
				ts += 3000
			}
		}
	}()
}

func TestSFUForwardsVideoAndPresence(t *testing.T) {
	ts, hub := newTestServer(t)

	publisher := newTestClient(t, ts, "publisher", true)
	publisher.writeVideo(t, make(chan struct{}))
	defer func() {
		_ = publisher.pc.Close()
		_ = publisher.conn.Close()
	}()

	// 配信が確立してから受信者を入室させる (後入室の購読経路を検証)。
	waitForPublishedTracks(t, hub, 1)

	receiver := newTestClient(t, ts, "receiver", false)

	// 新規参加者には既存 publisher のトラックが届く。
	var track *webrtc.TrackRemote
	select {
	case track = <-receiver.tracksCh:
	case <-time.After(30 * time.Second):
		t.Fatal("timed out waiting for forwarded track")
	}

	if track.Kind() != webrtc.RTPCodecTypeVideo {
		t.Fatalf("unexpected track kind: %s", track.Kind())
	}
	if track.StreamID() != publisher.id {
		t.Errorf("stream id = %q, want publisher id %q", track.StreamID(), publisher.id)
	}

	if err := track.SetReadDeadline(time.Now().Add(20 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	pkt, _, err := track.ReadRTP()
	if err != nil {
		t.Fatalf("read forwarded RTP: %v", err)
	}
	if !bytes.Equal(pkt.Payload, []byte{0x90, 0x00, 0x00, 0x01, 0xde, 0xad, 0xbe, 0xef}) {
		t.Errorf("unexpected payload: %x", pkt.Payload)
	}

	rooms, peers := hub.Stats()
	if rooms != 1 || peers != 2 {
		t.Errorf("stats = rooms %d peers %d, want 1/2", rooms, peers)
	}
}

func TestChatBroadcastAndLeave(t *testing.T) {
	ts, _ := newTestServer(t)

	a := newTestClient(t, ts, "alice", false)
	b := newTestClient(t, ts, "bob", false)

	if err := a.send(Inbound{Type: TypeChat, Text: "hello"}); err != nil {
		t.Fatalf("send chat: %v", err)
	}

	for _, c := range []*testClient{a, b} {
		select {
		case chat := <-c.chatCh:
			if chat.Text != "hello" || chat.FromName != "alice" || chat.From != a.id {
				t.Errorf("unexpected chat event: %+v", chat)
			}
		case <-time.After(10 * time.Second):
			t.Fatal("timed out waiting for chat")
		}
	}

	// 退出通知
	_ = a.conn.Close()
	select {
	case id := <-b.leftCh:
		if id != a.id {
			t.Errorf("peer-left id = %q, want %q", id, a.id)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting for peer-left")
	}
}

func TestRoomCapacity(t *testing.T) {
	cfg := testConfig()
	cfg.MaxPeersPerRoom = 2
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	hub := NewHub(cfg, log)

	mux := http.NewServeMux()
	mux.Handle("/ws", NewWebSocketHandler(cfg, hub, log))
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)

	_ = newTestClient(t, ts, "a", false)
	_ = newTestClient(t, ts, "b", false)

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
