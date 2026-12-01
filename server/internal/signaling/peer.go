package signaling

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"time"

	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"

	"github.com/peertalk/server/internal/config"
)

var (
	errPeerClosed = errors.New("peer is closed")
	errPeerReady  = errors.New("peer is already negotiated")
)

// Transport はシグナリング用の送信経路 (WebSocket) を抽象化します。
// テスト時に差し替えられるようインターフェースにしています。
type Transport interface {
	Send(Outbound) error
	Close() error
}

// Peer は 1 参加者に対応します。
// クライアントとの PeerConnection を 1 本だけ持ち、
// 送信トラックの受信・他参加者への転送・再ネゴシエーションを担当します。
type Peer struct {
	ID   string
	Name string

	transport Transport
	pc        *webrtc.PeerConnection
	log       *slog.Logger

	mu      sync.RWMutex
	room    *Room
	ready   bool // 初回 offer/answer が完了したか
	closed  bool
	mic     bool
	cam     bool
	sharing bool

	// 転送対象の受信トラック (publisher 側)
	publications map[string]*Publication
	// 他参加者から受け取る転送トラック (subscriber 側)
	subs map[string]*subscription
	// 初回ネゴシエーション完了前に届いた購読要求
	pendingSubs []*Publication

	negotiationPending bool

	// ネゴシエーションは 1 本の goroutine で直列化する。
	// クライアント側は「最初の offer を出す」「以降は answer を返す」だけなので、
	// glare (offer 衝突) は発生しない。
	negMu       sync.Mutex
	negotiateCh chan struct{}
	answerCh    chan webrtc.SessionDescription

	// リモート SDP の適用と ICE candidate 追加を直列化する。
	// candidate が answer 適用と同時に届いても壊れないようにする。
	sdpMu      sync.Mutex
	remoteSet  bool
	pendingICE []webrtc.ICECandidateInit

	// SDP 送信より先に ICE candidate を送ってしまうと、クライアント側で
	// 「offer/answer 受信前の candidate」となり適用に失敗する。
	// SDP を送るまでの間は candidate を保留し、送信後にまとめて流す。
	iceOutMu sync.Mutex
	holdICE  bool
	outICE   []webrtc.ICECandidateInit

	closeOnce sync.Once
	done      chan struct{}
}

// subscription は「他参加者のトラックを自分へ送る」ための送信側状態です。
type subscription struct {
	sender *webrtc.RTPSender
	pub    *Publication
}

// Publication は 1 参加者の 1 トラック (audio / video) の転送状態です。
type Publication struct {
	publisher *Peer
	kind      string // "audio" or "video"
	ssrc      uint32
	remote    *webrtc.TrackRemote
	local     *webrtc.TrackLocalStaticRTP
	done      chan struct{}
	closeOnce sync.Once
}

func (p *Publication) key() string { return p.publisher.ID + "/" + p.kind }

func (p *Publication) close() {
	p.closeOnce.Do(func() { close(p.done) })
}

func (p *Publication) isClosed() bool {
	select {
	case <-p.done:
		return true
	default:
		return false
	}
}

// requestKeyframe は配信元のブラウザへ PLI を送り、キーフレームを要求します。
func (p *Publication) requestKeyframe() {
	p.publisher.sendPLI(p.ssrc)
}

func newPeer(id, name string, transport Transport, cfg config.Config, log *slog.Logger) (*Peer, error) {
	p := &Peer{
		ID:           id,
		Name:         name,
		transport:    transport,
		log:          log.With("peer", id),
		mic:          true,
		cam:          true,
		publications: make(map[string]*Publication),
		subs:         make(map[string]*subscription),
		negotiateCh:  make(chan struct{}, 1),
		answerCh:     make(chan webrtc.SessionDescription, 1),
		done:         make(chan struct{}),
	}

	var iceServers []webrtc.ICEServer
	if len(cfg.ICEURLs) > 0 {
		iceServers = append(iceServers, webrtc.ICEServer{URLs: cfg.ICEURLs})
	}

	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{ICEServers: iceServers})
	if err != nil {
		return nil, fmt.Errorf("create peer connection: %w", err)
	}
	p.pc = pc

	// サーバー側で受信したトラックを他参加者へ転送する。
	pc.OnTrack(p.handleTrack)

	// ICE candidate は trickle でクライアントへ送る。
	// SDP 送信前に送らないよう、いったんキューに積んでから flush する。
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil {
			return // gathering 完了
		}
		init := c.ToJSON()
		p.iceOutMu.Lock()
		if p.holdICE {
			p.outICE = append(p.outICE, init)
			p.iceOutMu.Unlock()
			return
		}
		p.iceOutMu.Unlock()

		if err := p.Send(Outbound{Type: TypeICE, Candidate: &init}); err != nil {
			p.log.Debug("failed to send ICE candidate", "err", err)
		}
	})

	pc.OnConnectionStateChange(p.handleConnectionState)

	go p.negotiationLoop()

	return p, nil
}

// Send はシグナリングメッセージをクライアントへ送ります。
func (p *Peer) Send(msg Outbound) error {
	if p.isClosed() {
		return errPeerClosed
	}
	return p.transport.Send(msg)
}

func (p *Peer) setRoom(r *Room) {
	p.mu.Lock()
	p.room = r
	p.mu.Unlock()
}

func (p *Peer) getRoom() *Room {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.room
}

func (p *Peer) info() PeerInfo {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return PeerInfo{
		ID:      p.ID,
		Name:    p.Name,
		Mic:     p.mic,
		Cam:     p.cam,
		Sharing: p.sharing,
	}
}

// SetState はミュート・カメラ・画面共有の状態を更新し、更新後の情報を返します。
func (p *Peer) SetState(mic, cam, sharing *bool) PeerInfo {
	p.mu.Lock()
	if mic != nil {
		p.mic = *mic
	}
	if cam != nil {
		p.cam = *cam
	}
	if sharing != nil {
		p.sharing = *sharing
	}
	info := PeerInfo{ID: p.ID, Name: p.Name, Mic: p.mic, Cam: p.cam, Sharing: p.sharing}
	p.mu.Unlock()
	return info
}

func (p *Peer) isClosed() bool {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.closed
}

func (p *Peer) isReady() bool {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.ready
}

func (p *Peer) holdOutgoingICE() {
	p.iceOutMu.Lock()
	p.holdICE = true
	p.iceOutMu.Unlock()
}

// flushOutgoingICE は保留した candidate を送信順に流します。
// 必ず SDP メッセージを送った後に呼びます。
func (p *Peer) flushOutgoingICE() {
	p.iceOutMu.Lock()
	p.holdICE = false
	queued := p.outICE
	p.outICE = nil
	p.iceOutMu.Unlock()

	for i := range queued {
		if err := p.Send(Outbound{Type: TypeICE, Candidate: &queued[i]}); err != nil {
			p.log.Debug("failed to send queued ICE candidate", "err", err)
			return
		}
	}
}

// HandleInitialOffer はクライアントからの最初の SDP offer を処理します。
// サーバーは answer を返した後、既存参加者のトラックを AddTrack して
// 追加の offer を送ることで受信を開始します。
func (p *Peer) HandleInitialOffer(sdp string) error {
	p.negMu.Lock()

	if p.isClosed() {
		p.negMu.Unlock()
		return errPeerClosed
	}
	if p.isReady() {
		p.negMu.Unlock()
		return errPeerReady
	}

	offer := webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: sdp}
	if err := p.applyRemoteDescription(offer); err != nil {
		p.negMu.Unlock()
		return fmt.Errorf("set remote offer: %w", err)
	}

	answer, err := p.pc.CreateAnswer(nil)
	if err != nil {
		p.negMu.Unlock()
		return fmt.Errorf("create answer: %w", err)
	}
	p.holdOutgoingICE()
	if err = p.pc.SetLocalDescription(answer); err != nil {
		p.negMu.Unlock()
		return fmt.Errorf("set local answer: %w", err)
	}
	if err = p.Send(Outbound{Type: TypeAnswer, SDP: answer.SDP}); err != nil {
		p.negMu.Unlock()
		return fmt.Errorf("send answer: %w", err)
	}
	p.flushOutgoingICE()
	p.negMu.Unlock()

	p.activate()
	return nil
}

// applyRemoteDescription はリモート SDP を適用し、待機中の ICE candidate を流し込みます。
func (p *Peer) applyRemoteDescription(desc webrtc.SessionDescription) error {
	p.sdpMu.Lock()
	defer p.sdpMu.Unlock()

	if err := p.pc.SetRemoteDescription(desc); err != nil {
		return err
	}
	p.remoteSet = true

	for _, c := range p.pendingICE {
		if err := p.pc.AddICECandidate(c); err != nil {
			p.log.Debug("failed to add pending ICE candidate", "err", err)
		}
	}
	p.pendingICE = nil
	return nil
}

// activate は初回ネゴシエーション完了後の後処理を行います。
func (p *Peer) activate() {
	p.mu.Lock()
	p.ready = true
	pending := p.pendingSubs
	p.pendingSubs = nil
	p.mu.Unlock()

	for _, pub := range pending {
		p.addSubscription(pub)
	}
}

// DeliverAnswer はクライアントから届いた answer をネゴシエーション goroutine へ渡します。
func (p *Peer) DeliverAnswer(sdp string) {
	desc := webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: sdp}
	select {
	case p.answerCh <- desc:
	default:
		p.log.Warn("unexpected answer ignored (no negotiation in progress)")
	}
}

// AddICECandidate はクライアントから届いた ICE candidate を追加します。
// リモート SDP 適用前に届いた場合はキューに積みます。
func (p *Peer) AddICECandidate(c webrtc.ICECandidateInit) error {
	p.sdpMu.Lock()
	defer p.sdpMu.Unlock()

	if p.isClosed() {
		return errPeerClosed
	}
	if !p.remoteSet {
		p.pendingICE = append(p.pendingICE, c)
		return nil
	}
	return p.pc.AddICECandidate(c)
}

// handleTrack はクライアントが送信を開始したトラックを受け取り、会議室へ配信します。
func (p *Peer) handleTrack(remote *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
	r := p.getRoom()
	if r == nil {
		p.log.Warn("track received before joining a room")
		return
	}
	p.log.Info("track received", "kind", remote.Kind().String(), "ssrc", remote.SSRC())
	r.publish(p, remote)
}

func (p *Peer) handleConnectionState(state webrtc.PeerConnectionState) {
	p.log.Debug("peer connection state changed", "state", state.String())

	switch state {
	case webrtc.PeerConnectionStateFailed:
		p.log.Warn("peer connection failed, closing")
		p.Close()
	case webrtc.PeerConnectionStateDisconnected:
		// 一時的な切断の可能性があるため猶予を置いてから閉じる。
		go func() {
			timer := time.NewTimer(5 * time.Second)
			defer timer.Stop()
			select {
			case <-timer.C:
				if s := p.pc.ConnectionState(); s == webrtc.PeerConnectionStateDisconnected ||
					s == webrtc.PeerConnectionStateFailed {
					p.log.Warn("peer connection still disconnected, closing")
					p.Close()
				}
			case <-p.done:
			}
		}()
	}
}

// addPublication は配信トラックを登録します。同じ種別の重複は拒否します。
func (p *Peer) addPublication(pub *Publication) bool {
	p.mu.Lock()
	defer p.mu.Unlock()

	if p.closed {
		return false
	}
	if _, exists := p.publications[pub.key()]; exists {
		return false
	}
	p.publications[pub.key()] = pub
	return true
}

// publicationsSnapshot は配信中のトラック一覧を返します。
func (p *Peer) publicationsSnapshot() []*Publication {
	p.mu.RLock()
	defer p.mu.RUnlock()
	out := make([]*Publication, 0, len(p.publications))
	for _, pub := range p.publications {
		out = append(out, pub)
	}
	return out
}

// endPublication は配信終了時に登録を解除します。
func (p *Peer) endPublication(pub *Publication) {
	p.mu.Lock()
	if cur, ok := p.publications[pub.key()]; ok && cur == pub {
		delete(p.publications, pub.key())
	}
	p.mu.Unlock()
	pub.close()
}

// forward は受信した RTP を転送用トラックへ書き込みます。
// 購読者がまだネゴシエーション中で binding がない場合、WriteRTP はパケットを捨てます。
func (p *Peer) forward(pub *Publication) {
	defer p.endPublication(pub)

	for {
		pkt, _, err := pub.remote.ReadRTP()
		if err != nil {
			if !errors.Is(err, io.EOF) && !p.isClosed() && !pub.isClosed() {
				p.log.Debug("rtp read finished", "kind", pub.kind, "err", err)
			}
			return
		}
		if err := pub.local.WriteRTP(pkt); err != nil {
			p.log.Debug("rtp write failed", "kind", pub.kind, "err", err)
		}
	}
}

// addSubscription は他参加者のトラックを自分の PeerConnection へ追加します。
// AddTrack 後にサーバー主導で再ネゴシエーション (offer) を行います。
func (p *Peer) addSubscription(pub *Publication) {
	if pub.isClosed() {
		return
	}

	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	if !p.ready {
		// 初回 answer 送信前に AddTrack すると m-line が answer と食い違うため、
		// ネゴシエーション完了まで待たせる。
		p.pendingSubs = append(p.pendingSubs, pub)
		p.mu.Unlock()
		return
	}
	if _, exists := p.subs[pub.key()]; exists {
		p.mu.Unlock()
		return
	}
	p.mu.Unlock()

	// ネゴシエーション中に AddTrack すると offer とズレるため直列化する。
	p.negMu.Lock()
	defer p.negMu.Unlock()

	p.mu.RLock()
	closed, ready := p.closed, p.ready
	_, exists := p.subs[pub.key()]
	p.mu.RUnlock()
	if closed || !ready {
		return
	}
	if exists {
		return
	}

	sender, err := p.pc.AddTrack(pub.local)
	if err != nil {
		p.log.Error("failed to add forwarding track", "publisher", pub.publisher.ID, "kind", pub.kind, "err", err)
		return
	}

	p.mu.Lock()
	p.subs[pub.key()] = &subscription{sender: sender, pub: pub}
	p.mu.Unlock()

	// 同じネゴシエーションラウンドに複数トラックが追加された場合、
	// negotiateCh はバッファ 1 のため 1 回の offer にまとめられる。
	p.requestNegotiation()
	go p.watchRTCP(sender, pub)
}

// watchRTCP は購読側ブラウザが送る PLI を配信元へ転送します。
// これにより新規参加者や画面共有切替時にキーフレームが確実に届きます。
func (p *Peer) watchRTCP(sender *webrtc.RTPSender, pub *Publication) {
	for {
		pkts, _, err := sender.ReadRTCP()
		if err != nil {
			return
		}
		if pub.kind != "video" {
			continue
		}
		for _, pkt := range pkts {
			if _, ok := pkt.(*rtcp.PictureLossIndication); ok {
				pub.requestKeyframe()
			}
		}
	}
}

// sendPLI は配信元へキーフレーム要求を送ります。
func (p *Peer) sendPLI(ssrc uint32) {
	if p.isClosed() {
		return
	}
	if err := p.pc.WriteRTCP([]rtcp.Packet{&rtcp.PictureLossIndication{MediaSSRC: ssrc}}); err != nil {
		p.log.Debug("failed to send PLI", "err", err)
	}
}

// requestNegotiation はサーバー主導の再ネゴシエーションを要求します。
func (p *Peer) requestNegotiation() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.negotiationPending = true
	ready := p.ready
	p.mu.Unlock()

	if !ready {
		return // activate 後に改めて要求される
	}

	select {
	case p.negotiateCh <- struct{}{}:
	default:
		// すでに要求済み
	}
}

func (p *Peer) consumeNegotiation() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	pending := p.negotiationPending
	p.negotiationPending = false
	return pending
}

func (p *Peer) negotiationLoop() {
	for {
		select {
		case <-p.done:
			return
		case <-p.negotiateCh:
		}

		for p.consumeNegotiation() {
			if err := p.negotiate(); err != nil {
				if !errors.Is(err, errPeerClosed) {
					p.log.Error("renegotiation failed", "err", err)
					// 復旧不能なので接続を閉じる。read loop が終了し会議室から退出する。
					_ = p.transport.Close()
				}
				return
			}
		}
	}
}

// negotiate はサーバー主導の offer/answer を 1 回行います。
// クライアントは answer のみ返すため、offer の衝突は起きません。
func (p *Peer) negotiate() error {
	p.negMu.Lock()
	defer p.negMu.Unlock()

	if p.isClosed() {
		return errPeerClosed
	}

	// 前回のタイムアウト等で残った answer を捨てる。
	select {
	case <-p.answerCh:
	default:
	}

	offer, err := p.pc.CreateOffer(nil)
	if err != nil {
		return fmt.Errorf("create offer: %w", err)
	}
	p.holdOutgoingICE()
	if err := p.pc.SetLocalDescription(offer); err != nil {
		return fmt.Errorf("set local offer: %w", err)
	}
	if err := p.Send(Outbound{Type: TypeOffer, SDP: offer.SDP}); err != nil {
		return fmt.Errorf("send offer: %w", err)
	}
	p.flushOutgoingICE()

	timer := time.NewTimer(20 * time.Second)
	defer timer.Stop()

	select {
	case answer := <-p.answerCh:
		if err := p.applyRemoteDescription(answer); err != nil {
			return fmt.Errorf("set remote answer: %w", err)
		}
		return nil
	case <-timer.C:
		return errors.New("timeout waiting for answer")
	case <-p.done:
		return errPeerClosed
	}
}

// Close は PeerConnection・転送 goroutine・WebSocket を閉じます。
// 複数回呼ばれても安全です。
func (p *Peer) Close() {
	p.closeOnce.Do(func() {
		p.mu.Lock()
		p.closed = true
		pubs := make([]*Publication, 0, len(p.publications))
		for _, pub := range p.publications {
			pubs = append(pubs, pub)
		}
		p.mu.Unlock()

		close(p.done)
		for _, pub := range pubs {
			pub.close()
		}

		if err := p.pc.Close(); err != nil {
			p.log.Debug("peer connection close error", "err", err)
		}
		if err := p.transport.Close(); err != nil {
			p.log.Debug("transport close error", "err", err)
		}
		p.log.Info("peer closed")
	})
}
