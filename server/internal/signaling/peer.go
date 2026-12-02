package signaling

import (
	"errors"
	"sync"
)

var errPeerClosed = errors.New("peer is closed")

// Transport はシグナリング用の送信経路 (WebSocket) を抽象化します。
// テスト時に差し替えられるようインターフェースにしています。
type Transport interface {
	Send(Outbound) error
	Close() error
}

// Peer は会議室に在室する 1 参加者です。
//
// P2P メッシュ構成のため、サーバーはメディアを一切扱いません。
// この構造体は「誰がどの会議室にいて、どんな状態か」と
// 「シグナリングメッセージをどこへ送るか」だけを保持します。
type Peer struct {
	ID   string
	Name string

	transport Transport

	mu      sync.RWMutex
	room    *Room
	closed  bool
	mic     bool
	cam     bool
	sharing bool
	hand    bool
}

func newPeer(id, name string, transport Transport) *Peer {
	return &Peer{
		ID:        id,
		Name:      name,
		transport: transport,
		// 明示的な指定がない場合は「マイク ON / カメラ ON」として扱う。
		mic: true,
		cam: true,
	}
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

// info は他参加者へ配信してよい公開情報を返します。
func (p *Peer) info() PeerInfo {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return PeerInfo{
		ID:      p.ID,
		Name:    p.Name,
		Mic:     p.mic,
		Cam:     p.cam,
		Sharing: p.sharing,
		Hand:    p.hand,
	}
}

// SetState はミュート・カメラ・画面共有・挙手の状態を更新し、更新後の情報を返します。
// nil のフィールドは変更しません。
func (p *Peer) SetState(mic, cam, sharing, hand *bool) PeerInfo {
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
	if hand != nil {
		p.hand = *hand
	}
	info := PeerInfo{
		ID:      p.ID,
		Name:    p.Name,
		Mic:     p.mic,
		Cam:     p.cam,
		Sharing: p.sharing,
		Hand:    p.hand,
	}
	p.mu.Unlock()
	return info
}

func (p *Peer) isClosed() bool {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.closed
}

// Close は WebSocket を閉じます。複数回呼ばれても安全です。
// 会議室からの削除は Hub.Leave が担当します。
func (p *Peer) Close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.closed = true
	p.mu.Unlock()

	if err := p.transport.Close(); err != nil {
		// 呼び出し元でログを出すほどの情報はないため握りつぶす。
		_ = err
	}
}
