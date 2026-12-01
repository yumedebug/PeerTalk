import { useEffect, useMemo, useState } from "react";

import type { JoinOptions } from "../hooks/usePeerTalk";
import type { AppConfig } from "../lib/config";
import {
  CameraIcon,
  CameraOffIcon,
  MicIcon,
  MicOffIcon,
  UsersIcon,
} from "./Icons";

export interface LobbyProps {
  joining: boolean;
  config: AppConfig;
  initialRoom: string;
  onJoin(options: JoinOptions): void;
}

const NAME_STORAGE_KEY = "peertalk.displayName";

export function Lobby({ joining, config, initialRoom, onJoin }: LobbyProps) {
  const [name, setName] = useState(() => {
    try {
      return window.localStorage.getItem(NAME_STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [room, setRoom] = useState(() => initialRoom || randomRoomId());
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);

  useEffect(() => {
    if (initialRoom) setRoom(initialRoom);
  }, [initialRoom]);

  const roomIsValid = useMemo(() => /^[A-Za-z0-9_-]{1,64}$/.test(room.trim()), [room]);
  const canJoin = roomIsValid && name.trim().length > 0 && !joining;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canJoin) return;
    try {
      window.localStorage.setItem(NAME_STORAGE_KEY, name.trim());
    } catch {
      // ストレージが使えなくても参加自体は継続する。
    }
    onJoin({ room: room.trim(), name: name.trim(), mic, cam });
  };

  return (
    <div className="lobby">
      <div className="lobby-glow lobby-glow-a" aria-hidden="true" />
      <div className="lobby-glow lobby-glow-b" aria-hidden="true" />

      <header className="lobby-header">
        <div className="brand">
          <span className="brand-mark">P</span>
          <span className="brand-name">PeerTalk</span>
        </div>
        <span className="brand-tag">P2P MESH · MVP</span>
      </header>

      <main className="lobby-main">
        <section className="hero">
          <div className="hero-badge">
            <span className="pulse-dot" />
            サーバーはシグナリングだけ
          </div>
          <h1>
            ブラウザだけで、
            <br />
            つながる会議。
          </h1>
          <p className="hero-lead">
            音声と映像は参加者のブラウザ同士が直接やり取りします。
            Go サーバーは入退室と SDP / ICE の中継、チャットだけを担当します。
          </p>

          <ul className="hero-features">
            <li>
              <strong>P2P メッシュ</strong>
              <span>1 人あたり N-1 本の PeerConnection。メディアはサーバーを通りません。</span>
            </li>
            <li>
              <strong>画面共有・チャット</strong>
              <span>replaceTrack による再ネゴシエーション不要の画面共有。</span>
            </li>
            <li>
              <strong>{config.maxPeersPerRoom} 人まで</strong>
              <span>小規模チーム向けに最適化。3〜6 人での利用を推奨します。</span>
            </li>
          </ul>
        </section>

        <section className="join-card">
          <div className="join-card-head">
            <h2>会議に参加</h2>
            <p>会議室 ID を共有してメンバーを招待できます。</p>
          </div>

          <form onSubmit={submit} className="join-form">
            <label className="field">
              <span className="field-label">表示名</span>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例: ぬこぬこ"
                maxLength={32}
                autoComplete="nickname"
                required
                disabled={joining}
              />
            </label>

            <label className="field">
              <span className="field-label">
                会議室 ID
                <button
                  type="button"
                  className="field-action"
                  onClick={() => setRoom(randomRoomId())}
                  disabled={joining}
                >
                  新規 ID
                </button>
              </span>
              <input
                type="text"
                value={room}
                onChange={(event) => setRoom(event.target.value)}
                placeholder="例: calm-otter-4821"
                maxLength={64}
                spellCheck={false}
                autoComplete="off"
                required
                disabled={joining}
              />
              {!roomIsValid && (
                <span className="field-hint field-hint-error">
                  英数字・ハイフン・アンダースコア (64 文字以内) で入力してください。
                </span>
              )}
            </label>

            <div className="media-toggles">
              <button
                type="button"
                className={`media-toggle${mic ? "" : " is-off"}`}
                onClick={() => setMic((value) => !value)}
                aria-pressed={mic}
                disabled={joining}
              >
                {mic ? <MicIcon size={18} /> : <MicOffIcon size={18} />}
                <span>{mic ? "マイク ON" : "マイク OFF"}</span>
              </button>
              <button
                type="button"
                className={`media-toggle${cam ? "" : " is-off"}`}
                onClick={() => setCam((value) => !value)}
                aria-pressed={cam}
                disabled={joining}
              >
                {cam ? <CameraIcon size={18} /> : <CameraOffIcon size={18} />}
                <span>{cam ? "カメラ ON" : "カメラ OFF"}</span>
              </button>
            </div>

            <button type="submit" className="join-button" disabled={!canJoin}>
              {joining ? (
                <>
                  <span className="spinner" /> 接続中…
                </>
              ) : (
                <>会議に参加</>
              )}
            </button>

            <div className="join-meta">
              <span>
                <UsersIcon size={14} /> 最大 {config.maxPeersPerRoom} 人
              </span>
              <span>カメラ / マイクはブラウザが許可を求めます</span>
            </div>
          </form>

          <p className="join-note">
            HTTPS または localhost で開いてください。初回はカメラ・マイクの許可が必要です。
          </p>
        </section>
      </main>

      <footer className="lobby-footer">
        <span>PeerTalk — Go signaling + React + WebRTC</span>
        <span>メディアは P2P、チャットはサーバー経由</span>
      </footer>
    </div>
  );
}

function randomRoomId(): string {
  const adjectives = [
    "calm",
    "brave",
    "bright",
    "cosmic",
    "gentle",
    "happy",
    "lucky",
    "mellow",
    "rapid",
    "silent",
    "sunny",
    "witty",
  ];
  const animals = [
    "otter",
    "panda",
    "falcon",
    "koala",
    "lemur",
    "lynx",
    "orca",
    "puffin",
    "raven",
    "tiger",
    "whale",
    "wolf",
  ];

  const buffer = new Uint32Array(2);
  crypto.getRandomValues(buffer);
  const adjective = adjectives[buffer[0] % adjectives.length];
  const animal = animals[(buffer[0] >>> 8) % animals.length];
  const number = 1000 + (buffer[1] % 9000);
  return `${adjective}-${animal}-${number}`;
}
