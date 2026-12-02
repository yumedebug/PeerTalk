# PeerTalk

Cloudflare Workers (Durable Object) または Go のシグナリングサーバー + React +
ブラウザ WebRTC で作る、小規模チーム向けの **P2P ビデオ会議** MVP です。

音声・映像は参加者のブラウザ同士が **直接** やり取りし、シグナリング側は
入退室・SDP / ICE の交換・チャット・在室状態だけを中継します。
既定の公開構成は **Cloudflare Workers** で、VPS も常駐プロセスも不要です。
同じプロトコルを実装した Go サーバーも同梱しているため、自前ホストも選べます。

> **公開デモ**: <https://peertalk.nknk.workers.dev>

> **ステータス**
>
> - ✅ Cloudflare Workers + Durable Object 版 (VPS 不要・無料枠で動作)
> - ✅ Go シグナリングサーバー (WebSocket / 入退室 / 中継 / チャット / 状態)
> - ✅ React + TypeScript フロントエンド (ロビー / ビデオタイル / ミュート / 画面共有 / チャット)
> - ✅ P2P メッシュ (perfect negotiation 対応、ICE バッファリング)
> - ✅ Go 統合テスト / Chromium による E2E 確認 (Cloudflare 本番環境でも確認済み)
> - ✅ マルチステージ Dockerfile / docker-compose / GitHub Pages ワークフロー
> - ⏳ AI 議事録 (Whisper 文字起こし + 要約) はロードマップ

---

## 1. 特徴

| 機能 | 実装 |
| --- | --- |
| メディア | ブラウザ間の P2P メッシュ (N-1 本の PeerConnection) |
| シグナリング | Cloudflare Worker + Durable Object / Go (同一プロトコル) |
| 会議室 | Durable Object またはインメモリ、最大 6 人 (環境変数で 2〜16 に変更可) |
| マイク / カメラ | ON / OFF (`track.enabled`)、状態を全員へ同期 |
| 画面共有 | `RTCRtpSender.replaceTrack()` (再ネゴシエーション不要) |
| レイアウト | 自動 / タイル / スポットライト / サイドバー |
| 固定 | 参加者をピン留めしてメイン表示 (自分の画面だけ) |
| サイドパネル | 参加者 / チャットをタブで切り替え |
| チャット | WebSocket 経由で全員へ配信 (保存なし) |
| 招待 | URL の `?room=<会議室ID>` を共有 |
| デプロイ | Cloudflare Workers (推奨) / Go 単体 / Docker / GitHub Pages (フロントのみ) |

### P2P メッシュのトレードオフ

フルメッシュでは 1 人あたり **N-1 本** の PeerConnection を持ち、
上り帯域は人数に比例して増えます。

| 人数 | 1 人の上り接続数 | 現実性 |
| --- | --- | --- |
| 2〜4 人 | 1〜3 本 | 快適 |
| 5〜6 人 | 4〜5 本 | 低〜中解像度なら可 |
| 7 人以上 | 6 本以上 | 帯域・CPU 的に厳しい |

そのため既定の上限は **6 人** です。10 人規模を安定させたい場合は SFU
(サーバーで RTP を中継) が必要になります。

---

## 2. アーキテクチャ

```text
             WebSocket (SDP / ICE / chat / presence)
  Browser A ───────────────┐
  Browser B ───────────────┼──► Cloudflare Worker /ws
  Browser C ───────────────┘        └─ Durable Object (会議室ごと)
                                      └─ 在室者・中継

  (自前ホストの場合は Go サーバーが同じ役割を担当)

               ┌──────── 直接 P2P (DTLS-SRTP) ────────┐
               ▼                                      ▼
  Browser A ◄────────────► Browser B ◄────────────► Browser C
```

- **シグナリング側はメディアを一切扱いません。** offer / answer / ICE を宛先へ
  転送するだけです。Cloudflare の場合も音声・映像は Workers を通りません。
- 各ブラウザは「自分 + 他の参加者」の数だけ `RTCPeerConnection` を作ります。
- 公開に必要なのは HTTPS / WSS だけです。TURN を用意すれば
  厳しい NAT 環境でも接続できます。

### offer の方向と glare 回避

1. 新規参加者は `joined` で既存参加者の一覧を受け取ります。
2. **新規参加者だけが** 既存参加者へ向けて offer を送ります。
3. 既存参加者は offer を受け取り、answer を返します。
4. 以降の再ネゴシエーション (画面共有時のフォールバックなど) に備え、
   peer ID の辞書順で `polite` / `impolite` を決める **perfect negotiation** も実装しています。

この設計により、通常の入室では offer の衝突が起きません。

### ICE candidate の順序

`addIceCandidate()` はリモート SDP の適用前だと失敗します。
クライアントは SDP 受信前の candidate をキューに積み、SDP 適用後にまとめて流します。

### 画面共有

MVP では **映像トラックの差し替え** で実装しています。

```text
カメラ映像 ──replaceTrack──► 画面映像 ──► 同じ m-line で送信
```

- 再ネゴシエーション不要 (カメラ ON で入室した場合)
- カメラ OFF で入室し、相手の映像だけを受信している場合は、映像 m-line が
  `recvonly` のため、共有開始時だけ direction を `sendrecv` に変えて再ネゴシエーションします
- カメラと画面の同時配信は行わない (UI 上も排他)
- `state { sharing: true }` を全員へ送り、タイルを強調表示

### レイアウトと固定

Google Meet に近い表示切り替えをクライアント側で実装しています。

- **自動**: 画面共有または固定した参加者がいればスポットライト、
  いなければタイル
- **タイル**: 全員を同じ大きさのグリッドで表示
- **スポットライト**: 1 人を大きく表示し、ほかの参加者を下に並べる
- **サイドバー**: 1 人を大きく表示し、ほかの参加者を右側に並べる
- **固定 (ピン)**: タイルまたは参加者パネルのピンでメイン表示を固定。
  自分だけの表示で、ほかの参加者の画面には影響しません。
  タイル表示から固定すると、自動的にスポットライトへ切り替わります。
- 選択したレイアウトは `localStorage` に保存されます。

---

## 3. ディレクトリ構造

```text
PeerTalk/
├── web/                             # React + TypeScript (Vite)
│   ├── worker/index.ts              # Cloudflare Worker + Durable Object (シグナリング)
│   ├── wrangler.toml                # Workers / Durable Object / assets 設定
│   ├── tsconfig.worker.json         # Worker 用の型チェック設定
│   ├── src/
│   │   ├── components/              # Lobby / Room / VideoTile / ChatPanel / ControlBar
│   │   ├── hooks/usePeerTalk.ts     # セッション全体の状態管理
│   │   ├── lib/
│   │   │   ├── mesh.ts              # RTCPeerConnection メッシュ
│   │   │   ├── signaling.ts         # WebSocket クライアント
│   │   │   ├── layout.ts            # 自動 / タイル / スポットライト / サイドバー
│   │   │   └── config.ts            # /api/config と URL 解決
│   │   ├── types.ts                 # サーバーと共有する型
│   │   ├── App.tsx
│   │   └── styles.css
│   ├── package.json
│   └── vite.config.ts
├── server/                          # Go シグナリングサーバー (自前ホスト用)
│   ├── cmd/server/
│   │   ├── main.go                  # HTTP / WS / 静的配信 / graceful shutdown
│   │   └── main_test.go             # ハンドラのスモークテスト
│   ├── internal/
│   │   ├── config/config.go         # 環境変数 + .env 読み込み
│   │   └── signaling/
│   │       ├── messages.go          # ワイヤプロトコル
│   │       ├── hub.go               # 会議室の生成・削除・定員
│   │       ├── room.go              # 在室者管理 / ブロードキャスト / 中継
│   │       ├── peer.go              # 参加者の状態 (メディア非保持)
│   │       ├── client.go            # WebSocket ハンドラ
│   │       └── integration_test.go  # 入退室・中継・チャット・定員の結合テスト
│   ├── go.mod
│   └── go.sum
├── docs/protocol.md                 # WebSocket / WebRTC プロトコル仕様
├── .github/workflows/pages.yml      # GitHub Pages デプロイ (任意)
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 4. クイックスタート

### 必要なもの

- Go 1.24 以上
- Node.js 20 以上 (フロントエンド)
- カメラ / マイク (なくても「カメラ OFF」で参加可能)
- `localhost` または HTTPS (ブラウザの `getUserMedia` の要件)

VPS を用意せず公開する場合は **8.1 Cloudflare Workers** だけで完結します。
以下の 4.1〜4.3 はローカル開発 / 自前ホスト用です。

### 4.1 Go サーバーを起動 (自前ホスト / 開発)

```bash
cp .env.example .env          # 任意で編集
cd server
go run ./cmd/server
```

`http://localhost:8080` で待ち受けます。
`server/` から起動した場合は `server/.env` と リポジトリ直下の `.env` の両方を読みます
(既存の環境変数が優先)。

```bash
curl http://localhost:8080/healthz
# {"peers":0,"rooms":0,"status":"ok"}
```

### 4.2 フロントエンドを起動 (開発)

別ターミナルで:

```bash
cd web
npm install
npm run dev
```

`http://localhost:5173` を開きます。Vite が `/ws` と `/api` を
`http://localhost:8080` へプロキシします。

### 4.3 1 プロセスで配信 (本番に近い形)

```bash
cd web
npm run build

cd ../server
STATIC_DIR=../web/dist go run ./cmd/server
```

`http://localhost:8080` で SPA と WebSocket が同じオリジンから配信されます。
`ALLOWED_ORIGINS` の既定値に `http://localhost:8080` が含まれています。

### 4.4 動作確認

1. 2 つのブラウザ (または通常ウィンドウ + シークレット) で同じ URL を開く
2. 同じ会議室 ID を入力して参加
3. 互いの映像が表示され、チャットとミュート状態が同期することを確認
4. 画面共有を開始し、相手側のタイルに「画面共有中」が出ることを確認
5. コントロールバーの「レイアウト」でタイル / スポットライト / サイドバーを切り替え、
   参加者のピン留めでメイン表示が変わることを確認

---

## 5. 環境変数

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `PORT` | `8080` | HTTP / WebSocket の待ち受けポート |
| `ALLOWED_ORIGINS` | `http://localhost:5173,...,http://127.0.0.1:8080` | WebSocket / CORS を許可する Origin (カンマ区切り) |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | クライアントへ配布する STUN / TURN URL |
| `TURN_USERNAME` | (空) | TURN の長期認証ユーザー名 |
| `TURN_PASSWORD` | (空) | TURN のパスワード (`TURN_USERNAME` とセットで指定) |
| `MAX_PEERS_PER_ROOM` | `6` | 1 会議室の最大人数 (2〜16) |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `STATIC_DIR` | (空) | ビルド済みフロントエンドの配信ディレクトリ |
| `SHUTDOWN_TIMEOUT` | `10s` | graceful shutdown の待ち時間 |

`/api/config` は以下を返します。

```json
{
  "iceServers": [{ "urls": ["stun:stun.l.google.com:19302"] }],
  "maxPeersPerRoom": 6,
  "chatMaxLength": 2000,
  "topology": "mesh"
}
```

TURN を使う場合は `STUN_URLS` に `turn:...` を含め、
`TURN_USERNAME` / `TURN_PASSWORD` を設定すると `iceServers` に認証情報が追加されます。

> 本番では固定パスワードではなく、期限付きの一時資格情報 (TURN REST API) を
> 発行する実装を推奨します。

### Cloudflare Workers の設定

Workers 版では `PORT` / `ALLOWED_ORIGINS` / `STATIC_DIR` は使いません。
必要な値だけ `web/wrangler.toml` に追加します。

```toml
[vars]
MAX_PEERS_PER_ROOM = "6"
STUN_URLS = "stun:stun.l.google.com:19302"
# TURN_USERNAME = "peertalk"
# TURN_PASSWORD = "change-me"
```

シークレットは `npx wrangler secret put TURN_PASSWORD` でも設定できます。

---

## 6. テスト

### Go

```bash
cd server
go test ./... -v
```

`internal/signaling/integration_test.go` では実際の WebSocket クライアントを使い、
以下を検証します。

- 入室・`peer-joined` / `joined` の在室者一覧
- offer / answer / ICE が宛先だけに中継されること
- 宛先不在時のエラーと接続維持
- チャットの全員配信 (送信者へのエコーを含む)
- ミュート状態の配信
- 退出時の `peer-left`
- 定員超過
- 会議室 ID / 表示名の検証

### フロントエンド

```bash
cd web
npm run typecheck
npm run build
```

---

## 7. Docker

```bash
docker compose up --build
```

`http://localhost:8080` でフロントエンドとシグナリングサーバーが起動します。
マルチステージビルドで Node (Vite) → Go → Alpine の順に縮小します。

TURN (coturn) も一緒に起動する場合 (Linux の host ネットワークが必要):

```bash
PUBLIC_IP=<VPSのグローバルIP> \
TURN_USERNAME=peertalk \
TURN_PASSWORD=<強いパスワード> \
STUN_URLS="stun:stun.l.google.com:19302,turn:<VPSのグローバルIP>:3478?transport=udp" \
docker compose --profile turn up --build
```

coturn は `3478/udp` と UDP リレーポート `49160-49200` を使用します。
クラウドのセキュリティグループ / ファイアウォールで解放してください。

---

## 8. デプロイ

### 8.1 Cloudflare Workers (推奨 / VPS 不要)

フロントエンドとシグナリングを 1 つの Worker として公開します。`/ws` は会議室ごとの
Durable Object にルーティングされ、SDP / ICE / チャット / 在室状態だけを中継します。
音声・映像はブラウザ間の P2P のままで、Cloudflare を通りません。

必要なものは Cloudflare アカウントだけです (無料枠で動作)。

```bash
cd web
npm install
npx wrangler login     # 初回のみ
npm run deploy
```

- 初回は `web/wrangler.toml` の `name` を自分の Worker 名に変更してください。
- デプロイ後の URL は `https://<name>.<subdomain>.workers.dev` です。
- 現在のデモ: <https://peertalk.nknk.workers.dev>

`MAX_PEERS_PER_ROOM` / `STUN_URLS` / `TURN_USERNAME` / `TURN_PASSWORD` は
`wrangler.toml` の `[vars]` か Cloudflare ダッシュボードで設定できます。

CI からデプロイする場合は `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit、
Durable Objects: Edit) と `CLOUDFLARE_ACCOUNT_ID` を Secrets に置き、
`cd web && npx wrangler deploy` を実行してください。

#### 仕組み

- `worker/index.ts` が `/ws?room=<ID>` を `ROOMS.idFromName(room)` の
  Durable Object へ転送します。
- DO は WebSocket の attachment に参加者状態を保存するため、
  アイドル時の hibernation 後も在室者を復元できます。
- プロトコルは Go 版と同一です。`VITE_SIGNALING_URL` を省略すると
  同一オリジンの `/ws` に接続します。

### 8.2 GitHub Pages にフロントだけ置く (任意)

このリポジトリには `.github/workflows/pages.yml` が含まれています。
`main` へ push すると `web/` をビルドして GitHub Pages へデプロイします。
バックエンドは 8.1 の Worker などを別途用意してください。

#### Pages を有効化

リポジトリの **Settings → Pages → Build and deployment → Source** を
**GitHub Actions** に設定します。

#### バックエンド URL を設定

**Settings → Secrets and variables → Actions → Variables** に以下を追加します。

| 変数 | 例 | 必須 |
| --- | --- | --- |
| `VITE_SIGNALING_URL` | `wss://peertalk.nknk.workers.dev/ws` | 推奨 |
| `VITE_API_BASE_URL` | `https://peertalk.nknk.workers.dev` | 任意 |

- `VITE_SIGNALING_URL` を省略した場合、Pages 上では `wss://<公開ホスト>/ws` に
  接続しようとするため、別ホストのバックエンドへ繋ぐ場合は必ず設定してください。
- Go バックエンドを使う場合のみ、`ALLOWED_ORIGINS` に公開オリジンを追加します
  (パスは含めません)。Cloudflare Workers 版は `/api/config` に CORS ヘッダーを
  付けて返すため、追加設定は不要です。
- Pages は HTTPS なので、バックエンドも **WSS / HTTPS** が必要です
  (混在コンテンツはブロックされます)。

#### base パス

プロジェクトページ (`https://<user>.github.io/PeerTalk/`、カスタムドメイン設定時は
`https://amula.me/PeerTalk/`) では、ビルド時に `VITE_BASE=/PeerTalk/` が自動で設定されます
(ワークフロー内で `/${{ github.event.repository.name }}/` を渡しています)。

ローカルで同じパスを試す場合:

```bash
cd web
VITE_BASE=/PeerTalk/ npm run build
```

### 8.3 セルフホスト (Go / Docker / Fly.io)

Go サーバーは WebSocket を待ち受けるだけでよいため、VPS や Fly.io に置けます。
Docker は [7. Docker](#7-docker) を参照してください。
Pages から接続する場合は TLS 終端 (Caddy / nginx / クラウド LB) の後ろに置いてください。

---

## 9. セキュリティと制限 (MVP)

- **認証・認可はありません。** 会議室 ID を知っていれば誰でも参加できます。
  公開デモ以外では、入室トークン (JWT など) と会議室ごとの ACL を追加してください。
- 会議室の状態は Durable Object / Go プロセスのメモリ上にあります。
  参加者がいなくなると破棄され、Go サーバーの再起動でも消えます。
- チャットは保存されません。
- `ALLOWED_ORIGINS=*` は Go サーバーの開発時のみ使用してください。
- 会議室 ID はクライアントが生成する推測されにくい文字列です
  (`calm-otter-4821` 形式)。招待リンクの共有範囲に注意してください。
- 画面共有はカメラ映像の差し替えです。カメラと画面の同時配信はできません。
- 7 人以上では P2P メッシュの帯域が急増します。必要なら SFU へ移行してください。
- 録音・議事録はまだ実装していません。

---

## 10. ロードマップ

| Phase | 内容 |
| --- | --- |
| 1 | ✅ シグナリングサーバー (P2P メッシュ) |
| 2 | ✅ React フロントエンド (入室 / ビデオ / ミュート / 画面共有 / チャット) |
| 3 | ✅ Cloudflare Workers / Docker / GitHub Pages |
| 4 | AI 議事録: 会議音声を録音 → Whisper 文字起こし → 要約 |

### AI 議事録の設計メモ

1. クライアントで Web Audio API により全参加者の音声をミックスし、
   `MediaRecorder` (Opus / WebM) で録音する
2. 会議終了時に `POST /api/minutes` へ multipart で送信する
3. Go サーバーが OpenAI の文字起こし API (`whisper-1`) へ音声を転送する
4. 文字起こしを Chat Completions API に渡し、
   「要約 / 決定事項 / アクションアイテム」を JSON で生成する
5. 結果を Markdown としてダウンロードできるようにする

`OPENAI_API_KEY` はサーバーの環境変数からのみ読み込み、
リポジトリやフロントエンドには絶対に埋め込まないでください。
音声は処理後に削除し、永続保存しない方針です。

---

プロトコルの詳細は [docs/protocol.md](docs/protocol.md) を参照してください。
