// Package config は環境変数からサーバー設定を読み込みます。
package config

import (
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config は PeerTalk サーバーの実行時設定です。
type Config struct {
	// Addr は HTTP サーバーの待ち受けアドレス (例: ":8080")。
	Addr string
	// AllowedOrigins は WebSocket / CORS を許可する Origin の一覧。
	// "*" を指定するとすべて許可します (本番では非推奨)。
	AllowedOrigins []string
	// ICEURLs はクライアントへ配布する STUN/TURN サーバー URL。
	ICEURLs []string
	// MaxPeersPerRoom は 1 会議室あたりの最大参加人数。
	MaxPeersPerRoom int
	// ChatMaxLength はチャット 1 メッセージの最大文字数 (rune 数)。
	ChatMaxLength int
	// StaticDir はビルド済みフロントエンドを配信するディレクトリ。
	// 空の場合は静的配信を行いません (開発時は Vite が配信)。
	StaticDir string
	// ShutdownTimeout は graceful shutdown の待ち時間。
	ShutdownTimeout time.Duration
	// LogLevel は slog のログレベル。
	LogLevel slog.Level
}

// Load は環境変数から設定を読み込みます。不正な値はエラーを返します。
func Load() (Config, error) {
	cfg := Config{
		Addr:            ":" + getenv("PORT", "8080"),
		AllowedOrigins:  splitCSV(getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080")),
		ICEURLs:         splitCSV(getenv("STUN_URLS", "stun:stun.l.google.com:19302")),
		MaxPeersPerRoom: 10,
		ChatMaxLength:   2000,
		StaticDir:       os.Getenv("STATIC_DIR"),
		ShutdownTimeout: 10 * time.Second,
		LogLevel:        slog.LevelInfo,
	}

	if v := os.Getenv("MAX_PEERS_PER_ROOM"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 2 || n > 32 {
			return Config{}, fmt.Errorf("MAX_PEERS_PER_ROOM must be an integer between 2 and 32: %q", v)
		}
		cfg.MaxPeersPerRoom = n
	}

	if v := os.Getenv("SHUTDOWN_TIMEOUT"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil || d <= 0 {
			return Config{}, fmt.Errorf("invalid SHUTDOWN_TIMEOUT: %q", v)
		}
		cfg.ShutdownTimeout = d
	}

	if v := os.Getenv("LOG_LEVEL"); v != "" {
		if err := cfg.LogLevel.UnmarshalText([]byte(v)); err != nil {
			return Config{}, fmt.Errorf("invalid LOG_LEVEL: %q", v)
		}
	}

	if len(cfg.ICEURLs) == 0 {
		return Config{}, fmt.Errorf("STUN_URLS must contain at least one ICE server URL")
	}
	if len(cfg.AllowedOrigins) == 0 {
		return Config{}, fmt.Errorf("ALLOWED_ORIGINS must contain at least one origin")
	}

	return cfg, nil
}

func getenv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func splitCSV(s string) []string {
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
