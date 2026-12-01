package signaling

import (
	"sort"
	"sync"
)

// Room は 1 つの会議室を表します。
//
// クライアント同士が直接 PeerConnection を張る P2P メッシュ構成なので、
// サーバーは在室者の名簿とシグナリング (offer / answer / ICE) の中継だけを行います。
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

// add は参加者を追加します。定員超過の場合は ErrRoomFull を返します。
// 呼び出し側 (Hub) が hub.mu を保持している前提です。
func (r *Room) add(p *Peer) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if len(r.peers) >= r.hub.cfg.MaxPeersPerRoom {
		return ErrRoomFull
	}
	p.setRoom(r)
	r.peers[p.ID] = p
	return nil
}

// remove は参加者を削除し、会議室が空になったかどうかを返します。
// 通知とリソース解放はロックを解放してから行います。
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

	p.Close()
	return empty, true
}

// get は peer ID から在室者を引きます。シグナリングの中継先解決に使います。
func (r *Room) get(id string) (*Peer, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.peers[id]
	return p, ok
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

// relay は 1 対 1 のシグナリングメッセージを宛先へ転送します。
// 宛先が退室済みの場合は ErrPeerNotFound を返します。
func (r *Room) relay(from *Peer, to string, msg Outbound) error {
	target, ok := r.get(to)
	if !ok {
		return ErrPeerNotFound
	}
	// From はサーバー側で必ず上書きし、クライアントによる成りすましを防ぐ。
	msg.From = from.ID
	msg.FromName = from.Name
	if err := target.Send(msg); err != nil {
		return err
	}
	return nil
}
