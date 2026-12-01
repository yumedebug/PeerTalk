# PeerTalk

Go (Pion WebRTC) + React で作る、小規模チーム向けの P2P ビデオ会議 MVP です。
3〜10 人程度の会議室を想定し、サーバー側で RTP を中継する **SFU 構成** を採用しています。

> **現在の実装状況 (Phase 1)**
>
> - ✅ シグナリングサーバー (Go / WebSocket / Pion SFU)
> - ✅ 会議室管理・入退室通知・在室者状態 (ミュート / カメラ / 画面共有)
> - ✅ テキストチャット
> - ✅ RTP 転送・PLI 転送・再ネゴシエーション
> - ✅ 統合テスト (Pion クライアントによる映像転送・チャット・定員)
> - ⏳ React フロントエンド (Phase 2)
> - ⏳ Dockerfile / docker-compose.yml (Phase 3)
> - ⏳ AI 議事録 (Whisper 文字起こし + 要約) (Phase 4)

---

## 1. ディレクトリ構造

```text
PeerTalk/
├── server/                          # Go バックエンド
│   ├── cmd/
│   │   └── server/
│   │       └── main.go              # エントリポイント / HTTP / graceful shutdown
│   ├── internal/
│   │   ├── config/
│   │   │   └── config.go            # 環境変数の読み込み・検証
│   │   └── signaling/
│   │       ├── hub.go               # 会議室の生成・削除・定員管理
│   │       ├── room.go              # 在室者管理 / 配信トラックの fan-out
│   │       ├── peer.go              # PeerConnection / 再ネゴシエーション / RTP 転送
│   │       ├── client.go            # WebSocket ハンドラ / メッセージディスパッチ
│   │       ├── messages.go          # シグナリングのワイヤプロトコル
│   │       └── integration_test.go  # SFU / チャット / 定員の結合テスト
│   ├── go.mod
│   └── go.sum
├── web/                             # React (TypeScript) フロントエンド ※Phase 2
│   ├── src/
│   │   ├── components/              # VideoTile / ControlBar / ChatPanel など
│   │   ├── hooks/
│   │   │   └── usePeerTalk.ts       # WebSocket + RTCPeerConnection の制御
│   │   ├── lib/
│   │   │   └── webrtc.ts            # SDP / ICE のユーティリティ
│   │   ├── types.ts                 # サーバーと共有するメッセージ型
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── docs/
│   └── protocol.md                  # WebSocket / WebRTC のプロトコル仕様
├── Dockerfile                       # ※Phase 3
├── docker-compose.yml               # ※Phase 3
├── .env.example
├── .gitignore
└── README.md
```

---

## 2. アーキテクチャ

```text
  Browser A ──┐  WebSocket (SDP / ICE / chat / presence)
              ├──────────────► Go Server
  Browser B ──┤                  ├─ Hub   : 会議室管理
              │                  ├─ Room  : 参加者・トラック管理
  Browser C ──┘                  └─ Peer  : Pion PeerConnection × N
                                     │
        ┌────────────────────────────┘
        │  RTP (Opus / VP8)
        ▼
  Browser A ◄──┐
  Browser B ◄──┼── SFU: 受信した RTP を他の参加者へ fan-out
  Browser C ◄──┘
```

### なぜ SFU なのか

フルメッシュ P2P では 10 人で 1 人あたり 9 本の PeerConnection が必要になり、
上り帯域と CPU が急増します。本 MVP では **クライアントはサーバーと 1 本だけ
PeerConnection を張り、サーバーが RTP を中継する SFU** としました。

- クライアントの上りは「自分の音声 + 映像」の 1 本ずつで済む
- サーバーは受信トラックごとに `TrackLocalStaticRTP` を 1 つ作り、
  全購読者の PeerConnection へ `AddTrack` するだけで fan-out できる
- 新規参加者にはサーバーから SDP offer を送り、再ネゴシエーションで受信を開始する

### 画面共有

MVP では **映像トラックの `replaceTrack()`** で実装します。

1. 参加者は入室時にカメラ映像トラックを 1 本だけ送る
2. 画面共有開始時に `sender.replaceTrack(displayTrack)` へ差し替える
3. サーバーは同じ RTP ストリームとして転送を続ける (再ネゴシエーション不要)
4. 共有状態は `state` メッセージで他参加者へ通知し、UI 側で大きく表示する

これにより、カメラと画面を同時に送る構成より実装を大幅に単純化しています。
（同時配信が必要になった場合は、transceiver を 2 本に増やして拡張できます）

---

## 3. サーバーの起動

### 必要環境

- Go 1.24 以上
- Node.js 20 以上 (フロントエンド / Phase 2 以降)

### 起動

```bash
cd server
cp ../.env.example ../.env   # 必要に応じて編集 (シェルで export しても可)
go run ./cmd/server
```

起動すると以下が利用できます。

| エンドポイント | 説明 |
| --- | --- |
| `GET /healthz` | ヘルスチェック (会議室数・接続数) |
| `GET /api/config` | クライアント用 ICE サーバー設定 |
| `WS /ws` | シグナリング + チャット |

動作確認:

```bash
curl http://localhost:8080/healthz
curl http://localhost:8080/api/config
```

### 環境変数

| 変数 | デフォルト | 説明 |
| --- | --- | --- |
| `PORT` | `8080` | HTTP 待ち受けポート |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080` | WebSocket / CORS を許可する Origin (カンマ区切り) |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | クライアントへ配布する STUN URL (カンマ区切り) |
| `MAX_PEERS_PER_ROOM` | `10` | 1 会議室の最大人数 (2〜32) |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `STATIC_DIR` | (空) | ビルド済みフロントエンドの配信ディレクトリ |
| `SHUTDOWN_TIMEOUT` | `10s` | graceful shutdown の待ち時間 |

> TURN サーバーを使う場合は `STUN_URLS` に `turn:...` を追加してください
> (`/api/config` の `iceServers` としてそのまま配布されます)。

### テスト

```bash
cd server
go test ./... -v
```

`internal/signaling/integration_test.go` では、ブラウザの代わりに Pion クライアントを
使って以下を検証しています。

- 配信された VP8 RTP が別クライアントへ転送される
- 後から入室したクライアントにも既存トラックが届く
- チャットの全員配信 / 退出通知
- 会議室の定員超過エラー

---

## 4. セキュリティ上の注意 (MVP)

このサーバーは **認証・認可を実装していません**。インターネットへ直接公開せず、
ローカル / 社内ネットワークでの利用に留めてください。

- Origin 制限は `ALLOWED_ORIGINS` で設定する (`*` は開発時のみ)
- 会議室 ID は推測されにくいランダム文字列をクライアント側で生成する
- 本番化する場合は、入室トークン (JWT 等) と会議室ごとの ACL を追加する
- 通信は必ず HTTPS / WSS 経由にする (ブラウザの `getUserMedia` も localhost 以外では HTTPS 必須)

---

## 5. 今後の実装予定

| Phase | 内容 |
| --- | --- |
| 2 | React + TypeScript フロントエンド (入室 UI / ビデオタイル / ミュート / 画面共有 / チャット) |
| 3 | マルチステージ Dockerfile と docker-compose.yml |
| 4 | AI 議事録: クライアントで会議音声を録音 → サーバー経由で Whisper 文字起こし → 要約 |

プロトコルの詳細は [docs/protocol.md](docs/protocol.md) を参照してください。

### Phase 4: AI 議事録の設計メモ

実装時は以下の構成を想定しています。

1. クライアントが会議中の音声を Web Audio API でミックスし、`MediaRecorder`
   (Opus / WebM) で録音する
2. 会議終了時に `POST /api/minutes` へ音声と参加者名を multipart で送信する
3. Go サーバーが OpenAI の文字起こし API (`whisper-1`) へ音声を転送する
4. 得られた文字起こしを Chat Completions API に渡し、
   「要約 / 決定事項 / アクションアイテム」を JSON で生成する
5. 結果をクライアントへ返し、ダウンロード可能な Markdown として表示する

API キーは `.env` の `OPENAI_API_KEY` からのみ読み込み、リポジトリには絶対に
コミットしないでください。音声ファイルは処理後に削除し、永続保存は行いません。
