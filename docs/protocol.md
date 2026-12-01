# PeerTalk シグナリングプロトコル

ブラウザと Go サーバー間は `WS /ws` の JSON メッセージで通信します。
SDP / ICE の交換に加えて、チャットと在室状態も同じ WebSocket に相乗りさせています。

- エンドポイント: `ws://<host>:8080/ws` (本番は `wss://`)
- 1 メッセージ = 1 JSON オブジェクト
- 最大サイズ: 64 KiB (SDP を含むため)
- サーバーは 25 秒間隔で Ping を送信し、60 秒無応答で切断します

---

## 1. メッセージ一覧

### クライアント → サーバー

| type | フィールド | 説明 |
| --- | --- | --- |
| `join` | `room`, `name`, `mic?`, `cam?`, `sharing?` | 入室。最初に 1 回だけ送る |
| `offer` | `sdp` | 入室直後の初回 SDP offer |
| `answer` | `sdp` | サーバー主導 offer への answer |
| `ice` | `candidate` | ICE candidate (`RTCIceCandidate.toJSON()` 相当) |
| `chat` | `text` | チャット送信 (最大 2000 文字) |
| `state` | `mic?`, `cam?`, `sharing?` | ミュート / カメラ / 画面共有の状態更新 |

### サーバー → クライアント

| type | フィールド | 説明 |
| --- | --- | --- |
| `joined` | `room`, `selfId`, `peers[]` | 入室成功。既存参加者の一覧 |
| `peer-joined` | `peer` | 新しい参加者が入室した |
| `peer-left` | `peerId` | 参加者が退出した |
| `peer-state` | `peer` | 参加者の状態が変わった |
| `offer` | `sdp` | サーバー主導の再ネゴシエーション |
| `answer` | `sdp` | 初回 offer への answer |
| `ice` | `candidate` | ICE candidate |
| `chat` | `chat` | チャット受信 (送信者にもエコーされる) |
| `error` | `message` | エラー通知 |

`peer` オブジェクト:

```json
{
  "id": "a1b2c3d4e5f60708",
  "name": "Alice",
  "mic": true,
  "cam": true,
  "sharing": false
}
```

`chat` オブジェクト:

```json
{
  "from": "a1b2c3d4e5f60708",
  "fromName": "Alice",
  "text": "こんにちは",
  "sentAt": 1764576000000
}
```

`candidate` は `RTCPeerConnection.addIceCandidate()` にそのまま渡せる形式です。

```json
{
  "candidate": "candidate:...",
  "sdpMid": "0",
  "sdpMLineIndex": 0,
  "usernameFragment": "..."
}
```

---

## 2. 入室シーケンス

```text
Client                                    Server
  │                                          │
  │── join {room, name, mic, cam} ──────────►│ 会議室へ追加 (定員チェック)
  │◄──────── joined {selfId, peers[]} ───────│
  │                                          │── peer-joined ──► 既存参加者
  │                                          │
  │  getUserMedia()                          │
  │  RTCPeerConnection 作成                  │
  │  addTrack(audio), addTrack(video)        │
  │── offer {sdp} ──────────────────────────►│ SetRemoteDescription
  │◄──────── answer {sdp} ───────────────────│ CreateAnswer
  │◄──────── ice {candidate} ────────────────│ (SDP 送信後にまとめて)
  │── ice {candidate} ──────────────────────►│
  │                                          │
  │        (既存参加者のトラックがある場合)     │
  │◄──────── offer {sdp} ────────────────────│ AddTrack → 再ネゴシエーション
  │── answer {sdp} ─────────────────────────►│
  │◄════════ RTP (映像・音声) ═══════════════│
```

### 重要: offer の方向

- **最初の offer はクライアントが出します** (自分の送信トラックを載せるため)
- **2 回目以降の offer はサーバーが出します** (他参加者のトラックを追加するため)
- クライアントは 2 回目以降、`offer` を受けたら `answer` を返すだけです
- したがって offer の衝突 (glare) は発生しません

### ICE candidate の順序

`addIceCandidate()` はリモート SDP 適用前だと失敗します。
サーバーは SDP (`answer` / `offer`) を送信するまで ICE candidate を内部で保留し、
送信後にまとめて流します。クライアント側も、初回 `answer` 受信前に届いた
candidate はキューに積んでから適用してください。

---

## 3. メディアのマッピング

サーバーは参加者ごとに以下の 2 トラックを転送します。

| 種別 | track ID | stream ID |
| --- | --- | --- |
| 音声 | `<publisherId>-audio` | `<publisherId>` |
| 映像 | `<publisherId>-video` | `<publisherId>` |

ブラウザ側では `ontrack` の `event.streams[0].id` が **配信者の peer ID** に
なります。これを参加者タイルと紐付けてください。

```ts
pc.ontrack = (event) => {
  const publisherId = event.streams[0].id; // 配信者の peer ID
  const kind = event.track.kind;           // "audio" | "video"
  // publisherId のタイルに track を attach
};
```

サーバーは受信した RTP をそのまま `TrackLocalStaticRTP.WriteRTP()` で
書き込むため、コーデックはクライアント間で一致します (VP8 / Opus を想定)。

### 画面共有

画面共有は **カメラ映像トラックの差し替え** で行います。

```ts
const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
const sender = pc.getSenders().find((s) => s.track?.kind === "video");
await sender?.replaceTrack(display.getVideoTracks()[0]);

// UI へ共有状態を通知
ws.send(JSON.stringify({ type: "state", sharing: true }));
```

停止時は `replaceTrack(cameraTrack)` で戻し、`sharing: false` を送ります。
この方式では再ネゴシエーションが不要で、サーバー側の実装も変わりません。

---

## 4. 状態同期

ミュート・カメラ OFF は `track.enabled = false` で実装できます
(トラックを削除しないため再ネゴシエーション不要)。

```ts
ws.send(JSON.stringify({ type: "state", mic: false, cam: true }));
```

サーバーは更新後の `peer` を `peer-state` として **送信者以外** に配信します。
送信者自身の UI はローカル状態をそのまま使ってください。

---

## 5. エラー

`error` メッセージは接続を維持したまま送られるものと、
復旧不能で直後に切断されるものがあります。

| message | 原因 |
| --- | --- |
| `invalid room id ...` | 会議室 ID が `[A-Za-z0-9_-]{1,64}` に一致しない |
| `invalid display name ...` | 名前が空、または 32 文字超 |
| `room is full` | 定員超過 (接続は閉じられる) |
| `already joined a room` | `join` の二重送信 |
| `join a room before ...` | 入室前の操作 |
| `chat message is too long` | 2000 文字超 |
| `invalid offer: ...` | SDP の適用に失敗 (接続は閉じられる) |

クライアントは `error` を受けたらトースト表示し、
接続が閉じた場合はロビー画面へ戻す実装を推奨します。
