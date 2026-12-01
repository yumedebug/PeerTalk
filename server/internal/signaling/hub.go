package signaling

import (
	"errors"
	"log/slog"
	"sync"

	"github.com/peertalk/server/internal/config"
)

var (
	// ErrRoomFull は会議室の定員に達している場合に返されます。
	ErrRoomFull = errors.New("room is full")
	// ErrPeerNotFound はシグナリングの宛先が会議室に存在しない場合に返されます。
	ErrPeerNotFound = errors.New("peer not found")
)

// Hub はすべての会議室を管理します。プロセス内の単一インスタンスとして使います。
// MVP のため永続化は行いません。
type Hub struct {
	cfg config.Config
	log *slog.Logger

	mu    sync.Mutex
	rooms map[string]*Room
}

// NewHub は Hub を生成します。
func NewHub(cfg config.Config, log *slog.Logger) *Hub {
	return &Hub{
		cfg:   cfg,
		log:   log,
		rooms: make(map[string]*Room),
	}
}

// Join は参加者を会議室へ追加します。会議室がなければ作成します。
// 定員超過の場合は ErrRoomFull を返します。
func (h *Hub) Join(roomID string, p *Peer) (*Room, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	r, ok := h.rooms[roomID]
	if !ok {
		r = newRoom(roomID, h)
		h.rooms[roomID] = r
	}

	if err := r.add(p); err != nil {
		// 追加に失敗した空の会議室は残さない。
		if r.isEmpty() && h.rooms[roomID] == r {
			delete(h.rooms, roomID)
		}
		return nil, err
	}

	h.log.Info("peer joined room", "room", roomID, "peer", p.ID, "name", p.Name, "size", len(r.snapshot()))
	return r, nil
}

// Leave は参加者を会議室から削除します。最後の 1 人が抜けたら会議室も破棄します。
// 二重呼び出しに対して安全です。
func (h *Hub) Leave(p *Peer) {
	r := p.getRoom()
	if r == nil {
		return
	}

	empty, removed := r.remove(p)
	if !removed {
		return
	}

	if empty {
		h.mu.Lock()
		// room.remove 後、別の参加者が同じ会議室に join している可能性があるため再確認する。
		if cur, ok := h.rooms[r.ID]; ok && cur == r && r.isEmpty() {
			delete(h.rooms, r.ID)
		}
		h.mu.Unlock()
	}

	h.log.Info("peer left room", "room", r.ID, "peer", p.ID)
}

// Close はすべての会議室と PeerConnection を閉じます (サーバー停止時)。
func (h *Hub) Close() {
	h.mu.Lock()
	rooms := make([]*Room, 0, len(h.rooms))
	for _, r := range h.rooms {
		rooms = append(rooms, r)
	}
	h.rooms = make(map[string]*Room)
	h.mu.Unlock()

	for _, r := range rooms {
		for _, p := range r.snapshot() {
			p.Close()
		}
	}
}

// Stats はテストやヘルスチェック用の簡易統計を返します。
func (h *Hub) Stats() (rooms, peers int) {
	h.mu.Lock()
	rooms = len(h.rooms)
	roomList := make([]*Room, 0, len(h.rooms))
	for _, r := range h.rooms {
		roomList = append(roomList, r)
	}
	h.mu.Unlock()

	for _, r := range roomList {
		peers += len(r.snapshot())
	}
	return rooms, peers
}
