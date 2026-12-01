package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"github.com/peertalk/server/internal/config"
	"github.com/peertalk/server/internal/signaling"
)

// TestHandlerWebSocketUpgrade はミドルウェア越しでも WebSocket が確立できること、
// および join / joined の基本フローを検証します。
func TestHandlerWebSocketUpgrade(t *testing.T) {
	cfg := config.Config{
		Addr:            ":0",
		AllowedOrigins:  []string{"*"},
		MaxPeersPerRoom: 10,
		ChatMaxLength:   2000,
		ShutdownTimeout: time.Second,
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	hub := signaling.NewHub(cfg, log)

	ts := httptest.NewServer(newHandler(cfg, hub, log))
	defer ts.Close()

	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial websocket through middleware: %v", err)
	}
	defer conn.Close()

	if err := conn.WriteJSON(map[string]any{
		"type": "join",
		"room": "smoke",
		"name": "tester",
	}); err != nil {
		t.Fatalf("write join: %v", err)
	}

	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		var msg struct {
			Type   string `json:"type"`
			SelfID string `json:"selfId"`
			Room   string `json:"room"`
		}
		if err := conn.ReadJSON(&msg); err != nil {
			t.Fatalf("read message: %v", err)
		}
		if msg.Type == "joined" {
			if msg.SelfID == "" || msg.Room != "smoke" {
				t.Errorf("unexpected joined message: %+v", msg)
			}
			return
		}
	}
}

func TestHealthAndConfigEndpoints(t *testing.T) {
	cfg := config.Config{
		Addr:            ":0",
		AllowedOrigins:  []string{"http://localhost:5173"},
		ICEURLs:         []string{"stun:stun.example.org:3478"},
		MaxPeersPerRoom: 8,
		ChatMaxLength:   2000,
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	hub := signaling.NewHub(cfg, log)

	ts := httptest.NewServer(newHandler(cfg, hub, log))
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/healthz")
	if err != nil {
		t.Fatalf("healthz: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Errorf("healthz status = %d", resp.StatusCode)
	}

	resp2, err := http.Get(ts.URL + "/api/config")
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	defer resp2.Body.Close()

	var body struct {
		ICEServers []struct {
			URLs []string `json:"urls"`
		} `json:"iceServers"`
		MaxPeersPerRoom int `json:"maxPeersPerRoom"`
	}
	if err := json.NewDecoder(resp2.Body).Decode(&body); err != nil {
		t.Fatalf("decode config: %v", err)
	}
	if len(body.ICEServers) != 1 || len(body.ICEServers[0].URLs) != 1 ||
		body.ICEServers[0].URLs[0] != "stun:stun.example.org:3478" {
		t.Errorf("unexpected iceServers: %+v", body.ICEServers)
	}
	if body.MaxPeersPerRoom != 8 {
		t.Errorf("maxPeersPerRoom = %d", body.MaxPeersPerRoom)
	}
}
