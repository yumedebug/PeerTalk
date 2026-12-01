# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# 1. フロントエンド (Vite / React)
# ---------------------------------------------------------------------------
FROM node:22-alpine AS web

WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY web/ ./

# GitHub Pages のプロジェクトページでは VITE_BASE=/PeerTalk/ を渡す。
# VITE_SIGNALING_URL / VITE_API_BASE_URL は同一オリジン配信なら空でよい。
ARG VITE_BASE=/
ARG VITE_SIGNALING_URL=
ARG VITE_API_BASE_URL=
ENV VITE_BASE=${VITE_BASE} \
    VITE_SIGNALING_URL=${VITE_SIGNALING_URL} \
    VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

# ---------------------------------------------------------------------------
# 2. シグナリングサーバー (Go)
# ---------------------------------------------------------------------------
FROM golang:1.24-alpine AS server

WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download

COPY server/ ./
RUN CGO_ENABLED=0 GOOS=linux go build \
    -trimpath -ldflags="-s -w" \
    -o /out/peertalk-server ./cmd/server

# ---------------------------------------------------------------------------
# 3. 実行イメージ
# ---------------------------------------------------------------------------
FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S peertalk \
    && adduser -S -G peertalk -h /app peertalk

WORKDIR /app

COPY --from=server /out/peertalk-server /usr/local/bin/peertalk-server
COPY --from=web /app/web/dist /app/web

ENV PORT=8080 \
    STATIC_DIR=/app/web \
    MAX_PEERS_PER_ROOM=6 \
    LOG_LEVEL=info

USER peertalk
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["peertalk-server"]
