package signaling

import (
	"sort"
	"sync"

	"github.com/pion/webrtc/v4"
)

// Room は 1 つの会議室を表します。
// WebRTC は Pion による SFU (Selective Forwarding Unit) 構成で、
// 各参加者はサーバーと 1 本の PeerConnection を張り、
// サーバーが受信した RTP を他の参加者へ転送します。
type Room struct {
	ID  string
	hub *Hub

	mu    sync.RWMutex
	peers map[string]*Peer
}

func newRoom(id string, hub *Hub) *Room {
	return &Room{
		ID:    id,
		hub:   hub,
		peers: make(map[string]*Peer),
	}
}

// add は参加者を追加し、既存参加者が配信中のトラックを購読予約します。
// 呼び出し側 (Hub) が hub.mu を保持している前提です。
func (r *Room) add(p *Peer) error {
	r.mu.Lock()
	if len(r.peers) >= r.hub.cfg.MaxPeersPerRoom {
		r.mu.Unlock()
		return ErrRoomFull
	}

	p.setRoom(r)
	r.peers[p.ID] = p
	r.mu.Unlock()

	// 後から入室した参加者にも既存の映像・音声が届くようにする。
	// 初回 offer/answer 前は Peer 側で pendingSubs に積まれ、完了後に AddTrack される。
	for _, q := range r.snapshot() {
		if q.ID == p.ID {
			continue
		}
		for _, pub := range q.publicationsSnapshot() {
			p.addSubscription(pub)
		}
	}
	return nil
}

// remove は参加者を削除し、会議室が空になったかどうかを返します。
// PeerConnection のクローズや通知はロックを解放してから行います。
func (r *Room) remove(p *Peer) (empty bool, removed bool) {
	r.mu.Lock()
	if _, ok := r.peers[p.ID]; !ok {
		r.mu.Unlock()
		return false, false
	}
	delete(r.peers, p.ID)
	empty = len(r.peers) == 0
	others := make([]*Peer, 0, len(r.peers))
	for _, q := range r.peers {
		others = append(others, q)
	}
	r.mu.Unlock()

	left := Outbound{Type: TypePeerLeft, PeerID: p.ID}
	for _, q := range others {
		if err := q.Send(left); err != nil {
			r.hub.log.Debug("failed to notify peer-left", "peer", q.ID, "err", err)
		}
	}

	// 送信処理から切り離してからリソースを解放する。
	p.Close()
	return empty, true
}

// snapshot は在室者一覧を ID 順で返します (UI の表示順を安定させるため)。
func (r *Room) snapshot() []*Peer {
	r.mu.RLock()
	out := make([]*Peer, 0, len(r.peers))
	for _, p := range r.peers {
		out = append(out, p)
	}
	r.mu.RUnlock()

	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func (r *Room) isEmpty() bool {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return len(r.peers) == 0
}

// peerInfos はクライアントへ送る公開情報の一覧を返します。
func (r *Room) peerInfos() []PeerInfo {
	peers := r.snapshot()
	out := make([]PeerInfo, 0, len(peers))
	for _, p := range peers {
		out = append(out, p.info())
	}
	return out
}

// broadcast は exceptID 以外の全参加者へメッセージを送ります。
func (r *Room) broadcast(msg Outbound, exceptID string) {
	for _, p := range r.snapshot() {
		if p.ID == exceptID {
			continue
		}
		if err := p.Send(msg); err != nil {
			r.hub.log.Debug("broadcast failed", "peer", p.ID, "type", msg.Type, "err", err)
		}
	}
}

// publish は参加者 p が送信を開始したトラックを他の参加者へ転送する準備をします。
//
// 1 参加者につき音声 1 本・映像 1 本を想定しています。
// 画面共有は映像トラックの replaceTrack によって行われるため、
// ここでは「映像が 1 本」という前提が保たれます。
func (r *Room) publish(p *Peer, remote *webrtc.TrackRemote) {
	kind := remote.Kind().String()
	codec := remote.Codec().RTPCodecCapability

	// 転送用のローカルトラック。同じトラックを複数の PeerConnection に
	// AddTrack すると、WriteRTP 1 回で全員へ配信されます。
	local, err := webrtc.NewTrackLocalStaticRTP(codec, p.ID+"-"+kind, p.ID)
	if err != nil {
		r.hub.log.Error("failed to create forwarding track", "peer", p.ID, "kind", kind, "err", err)
		return
	}

	pub := &Publication{
		publisher: p,
		kind:      kind,
		ssrc:      uint32(remote.SSRC()),
		remote:    remote,
		local:     local,
		done:      make(chan struct{}),
	}
	if !p.addPublication(pub) {
		r.hub.log.Warn("duplicate publication ignored", "peer", p.ID, "kind", kind)
		return
	}

	r.hub.log.Info("track published", "room", r.ID, "peer", p.ID, "kind", kind, "ssrc", pub.ssrc)

	for _, q := range r.snapshot() {
		if q.ID == p.ID {
			continue
		}
		q.addSubscription(pub)
	}

	// RTP の読み出しと転送はトラックごとに 1 goroutine で行う。
	go p.forward(pub)
}
