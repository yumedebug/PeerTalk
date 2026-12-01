// PeerTalk は小規模ビデオ会議向けのシグナリングサーバーです。
//
// メディアはブラウザ同士が直接やり取りする P2P メッシュ構成で、
// このサーバーは WebSocket 上で SDP / ICE / チャット / 在室状態を中継するだけです。
//
//	go run ./cmd/server
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/peertalk/server/internal/config"
	"github.com/peertalk/server/internal/signaling"
)

func main() {
	// ローカル開発用。server/.env または リポジトリ直下の .env を読み込む。
	// 既存の環境変数が優先され、ファイルがなくても動作する。
	_ = config.LoadDotEnv(".env")
	_ = config.LoadDotEnv("../.env")

	cfg, err := config.Load()
	if err != nil {
		slog.Error("invalid configuration", "err", err)
		os.Exit(1)
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))
	slog.SetDefault(logger)

	hub := signaling.NewHub(cfg, logger)

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           newHandler(cfg, hub, logger),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("PeerTalk server listening", "addr", cfg.Addr, "maxPeersPerRoom", cfg.MaxPeersPerRoom)
		errCh <- srv.ListenAndServe()
	}()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	select {
	case <-ctx.Done():
		logger.Info("shutdown signal received")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("http server error", "err", err)
			os.Exit(1)
		}
	}

	// WebSocket は http.Server.Shutdown では閉じられないため、
	// 先に Hub を閉じて各 PeerConnection / WebSocket を解放する。
	hub.Close()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Warn("graceful shutdown timed out", "err", err)
	}
	logger.Info("server stopped")
}

func newHandler(cfg config.Config, hub *signaling.Hub, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /healthz", healthHandler(hub))
	mux.Handle("GET /api/config", configHandler(cfg))
	mux.Handle("/ws", signaling.NewWebSocketHandler(cfg, hub, logger))

	if cfg.StaticDir != "" {
		logger.Info("serving static frontend", "dir", cfg.StaticDir)
		mux.Handle("/", spaHandler(cfg.StaticDir))
	}

	return loggingMiddleware(corsMiddleware(mux, cfg.AllowedOrigins), logger)
}

func healthHandler(hub *signaling.Hub) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rooms, peers := hub.Stats()
		writeJSON(w, http.StatusOK, map[string]any{
			"status": "ok",
			"rooms":  rooms,
			"peers":  peers,
		})
	})
}

// configHandler はフロントエンドへ ICE サーバー設定を配布します。
func configHandler(cfg config.Config) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		iceServer := map[string]any{"urls": cfg.ICEURLs}
		// TURN は長期認証情報が必要。STUN のみの場合は含めない。
		if cfg.ICEUsername != "" {
			iceServer["username"] = cfg.ICEUsername
			iceServer["credential"] = cfg.ICECredential
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"iceServers":      []map[string]any{iceServer},
			"maxPeersPerRoom": cfg.MaxPeersPerRoom,
			"chatMaxLength":   cfg.ChatMaxLength,
			"topology":        "mesh",
		})
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// spaHandler は存在しないパスを index.html にフォールバックする静的配信です。
func spaHandler(dir string) http.Handler {
	fs := http.FileServer(http.Dir(dir))
	index := filepath.Join(dir, "index.html")

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}
		clean := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if clean == "." || strings.HasPrefix(clean, "..") {
			clean = "index.html"
		}
		if _, err := os.Stat(filepath.Join(dir, clean)); err != nil {
			http.ServeFile(w, r, index)
			return
		}
		fs.ServeHTTP(w, r)
	})
}

// corsMiddleware は開発時に Vite dev server から API を叩けるようにします。
func corsMiddleware(next http.Handler, allowed []string) http.Handler {
	allowAll := false
	set := make(map[string]struct{}, len(allowed))
	for _, o := range allowed {
		if o == "*" {
			allowAll = true
			continue
		}
		set[strings.ToLower(o)] = struct{}{}
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			_, ok := set[strings.ToLower(origin)]
			if allowAll || ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

// Hijack は WebSocket アップグレードのために必要です。
// ラッパーがこれを実装していないと gorilla/websocket が失敗します。
func (r *statusRecorder) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hijacker, ok := r.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("response writer does not support hijacking")
	}
	return hijacker.Hijack()
}

func (r *statusRecorder) Flush() {
	if flusher, ok := r.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func loggingMiddleware(next http.Handler, log *slog.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		log.Debug("http request", "method", r.Method, "path", r.URL.Path, "status", rec.status, "duration", time.Since(start))
	})
}
