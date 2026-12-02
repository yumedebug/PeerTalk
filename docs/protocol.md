# PeerTalk シグナリングプロトコル

ブラウザとシグナリングサーバー間は `WS /ws` の JSON メッセージで通信します。
P2P メッシュ構成のため、サーバーは **SDP / ICE を解釈せず、宛先参加者へ中継するだけ** です。
チャットと在室状態も同じ WebSocket に相乗りさせています。

このプロトコルは 2 つの実装で共通です。

- **Cloudflare Workers 版** (`web/worker/index.ts`): 公開デモの既定構成
- **Go 版** (`server/`): 自前ホスト用の参照実装

- エンドポイント: `ws://<host>:8080/ws` (本番は `wss://`)
- Cloudflare Workers 版は `/ws?room=<会議室ID>` で接続し、
  クエリの会議室 ID から Durable Object を特定します
  (Go 版はクエリを無視し、`join` の `room` を使用)
- 1 メッセージ = 1 JSON オブジェクト
- 最大サイズ: 64 KiB (SDP を含むため)
- Go 版は 25 秒間隔で Ping を送信し、60 秒無応答で切断します
- `offer` / `answer` / `ice` には宛先 `to` が必須です
- サーバーは中継時に `from` / `fromName` を **必ず上書き** します (成りすまし防止)

---

## 1. メッセージ一覧

### クライアント → サーバー

| type | フィールド | 説明 |
| --- | --- | --- |
| `join` | `room`, `name`, `mic?`, `cam?`, `sharing?` | 入室。最初に 1 回だけ送る |
| `offer` | `to`, `sdp` | 宛先参加者への SDP offer |
| `answer` | `to`, `sdp` | 宛先参加者への SDP answer |
| `ice` | `to`, `candidate` | 宛先参加者への ICE candidate |
| `chat` | `text` | チャット送信 (最大 2000 文字) |
| `reaction` | `emoji` | リアクション送信 (許可された絵文字のみ) |
| `state` | `mic?`, `cam?`, `sharing?`, `hand?` | ミュート / カメラ / 画面共有 / 挙手の状態更新 |

### サーバー → クライアント

| type | フィールド | 説明 |
| --- | --- | --- |
| `joined` | `room`, `selfId`, `peers[]` | 入室成功。既存参加者の一覧 (自分を除く) |
| `peer-joined` | `peer` | 新しい参加者が入室した |
| `peer-left` | `peerId` | 参加者が退出した |
| `peer-state` | `peer` | 参加者の状態が変わった (送信者以外へ) |
| `offer` | `from`, `fromName`, `sdp` | 中継された SDP offer |
| `answer` | `from`, `fromName`, `sdp` | 中継された SDP answer |
| `ice` | `from`, `fromName`, `candidate` | 中継された ICE candidate |
| `chat` | `chat` | チャット受信 (送信者にもエコーされる) |
| `reaction` | `reaction` | リアクション受信 (送信者にもエコーされる) |
| `error` | `message` | エラー通知 |

### `peer` オブジェクト

```json
{
  "id": "a1b2c3d4e5f60708",
  "name": "Alice",
  "mic": true,
  "cam": true,
  "sharing": false,
  "hand": false
}
```

### `chat` オブジェクト

```json
{
  "from": "a1b2c3d4e5f60708",
  "fromName": "Alice",
  "text": "こんにちは",
  "sentAt": 1764576000000
}
```

### `reaction` オブジェクト

```json
{
  "from": "a1b2c3d4e5f60708",
  "fromName": "Alice",
  "emoji": "👍",
  "sentAt": 1764576000000
}
```

リアクションは保存せず、チャットと同じく送信者を含む全員へ配信されます。
サーバーは許可リスト (`👍 🎉 👏 ❤️ 😂 😮 🙌 🔥`) 以外を拒否します。

### `candidate` オブジェクト

`RTCPeerConnection.addIceCandidate()` にそのまま渡せる形式です。

```json
{
  "candidate": "candidate:...",
  "sdpMid": "0",
  "sdpMLineIndex": 0,
  "usernameFragment": "..."
}
```

---

## 2. 入室シーケンス (P2P メッシュ)

新規参加者 **B** が、既存参加者 **A** と直接つながる例です。

```text
Client A (既存)                        Server                        Client B (新規)
    │                                    │                                │
    │                                    │◄──────── join {room, name} ────│
    │◄─────── peer-joined {peer: B} ─────│─────── joined {peers: [A]} ───►│
    │                                    │                                │
    │                                    │◄──────── offer {to: A, sdp} ───│  B が A を呼ぶ
    │◄─────── offer {from: B, sdp} ──────│                                │
    │──── answer {to: B, sdp} ──────────►│─────── answer {from: A} ──────►│
    │──── ice {to: B, candidate} ───────►│─────── ice {from: A} ─────────►│
    │◄─────── ice {from: B} ─────────────│◄─────── ice {to: A} ───────────│
    │                                    │                                │
    │◄══════════════════ DTLS-SRTP (ブラウザ間で直接) ═══════════════════►│
```

複数の既存参加者がいる場合、B は `joined.peers[]` の各参加者へ offer を送ります。
A 側は `peer-joined` を受け取った時点で PeerConnection を用意し、offer を待ちます。

### なぜ新規参加者だけが offer を出すのか

両者が同時に offer を出すと glare (衝突) が発生します。
「新規参加者が既存参加者へ」という一方向のルールにすることで、
通常の入室では衝突しません。

### perfect negotiation (フォールバック)

画面共有のフォールバックなどで再ネゴシエーションが起きる可能性があるため、
クライアントは peer ID の辞書順で役割を決めています。

```text
polite    = selfId > peerId
impolite  = selfId < peerId
```

offer 衝突時:

- impolite 側は受信した offer を無視し、自分の offer を優先
- polite 側は `setLocalDescription({ type: "rollback" })` して相手の offer を受け入れ、answer を返す

---

## 3. ICE candidate の順序

`addIceCandidate()` はリモート SDP の適用前だと失敗します。

- クライアントは `offer` / `answer` を適用するまで受信 candidate をキューに積む
- SDP 適用後にまとめて `addIceCandidate()` する
- 古い世代の candidate に起因する失敗は無視してよい (perfect negotiation の rollback 時など)

サーバーは candidate の内容を検証しません。宛先会議室にいる参加者へそのまま渡します。

---

## 4. メディアのマッピング

各 PeerConnection は **1 人のリモート参加者** に対応するため、
`event.streams[0].id` から配信者を推測する必要はありません。

```ts
pc.ontrack = (event) => {
  // この pc は peerId 専用。音声は audio、映像は video。
  const kind = event.track.kind; // "audio" | "video"
  remoteStream.addTrack(event.track);
};
```

- 音声: マイク 1 本
- 映像: カメラ 1 本 (画面共有中は画面トラックに差し替え)

### 画面共有

```ts
const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
const track = display.getVideoTracks()[0];

// 全参加者の video sender を差し替える
for (const pc of peerConnections) {
  const sender = pc.getSenders().find((s) => s.track?.kind === "video");
  await sender?.replaceTrack(track);
}

ws.send(JSON.stringify({ type: "state", sharing: true }));
```

停止時は `replaceTrack(cameraTrack)` で戻し、`sharing: false` を送ります。
カメラ ON で入室していれば `replaceTrack` は再ネゴシエーションを必要としません。

カメラ OFF / マイクのみで入室した場合、映像の m-line は存在しないか、
相手の映像を受信する `recvonly` になっています。この状態で画面共有を始めると、
クライアントは `transceiver.direction = "sendrecv"` に変更して再ネゴシエーションします
(perfect negotiation の対象)。停止後は `replaceTrack(null)` を呼び、m-line は維持します。

---

## 5. 状態同期

ミュート・カメラ OFF は `track.enabled = false` で実装します
(トラックを削除しないため再ネゴシエーション不要)。

```ts
ws.send(JSON.stringify({ type: "state", mic: false, cam: true, hand: true }));
```

サーバーは更新後の `peer` を `peer-state` として **送信者以外** に配信します。
送信者自身の UI はローカル状態をそのまま使ってください。

### チャット

`chat` は送信者を含む会議室の全員へエコーされます。
クライアントは自分のメッセージをローカルで追加せず、サーバーからのエコーを表示すると
二重表示を避けられます (本実装はこの方式)。

---

## 6. バリデーションとエラー

| 条件 | 動作 |
| --- | --- |
| 会議室 ID が `^[A-Za-z0-9_-]{1,64}$` に一致しない | `error` (接続維持) |
| 表示名が空、または 32 文字超 | `error` (接続維持) |
| 定員超過 | `error: "room is full"` の直後に切断 |
| `join` の二重送信 | `error` (接続維持) |
| 入室前のシグナリング | `error` (接続維持) |
| 宛先 `to` が存在しない | `error: "peer not found: <id>"` (接続維持) |
| 自分自身への offer / answer | `error` (接続維持) |
| `sdp` が空 | `error` (接続維持) |
| チャットが 2000 文字超 | `error` (接続維持) |
| 未知の `type` | `error` (接続維持) |

クライアントは `error` を受けたらトースト表示し、接続が閉じた場合はロビーへ戻します。

---

## 7. 制限

- 認証・認可なし (会議室 ID を知っていれば参加可能)
- 会議室・在室状態はメモリ上 (Go サーバー再起動で消える。Workers 版は
  参加者がいなくなると Durable Object が破棄される)
- チャットは永続化しない
- メディアの録音・議事録は未実装
- 7 人以上の P2P メッシュは帯域・CPU 的に非推奨 (既定上限 6 人)

将来、認証を追加する場合は `join` に短命トークンを含め、
サーバー側で会議室ごとの ACL を検証してください。
