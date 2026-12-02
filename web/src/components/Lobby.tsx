import { useEffect, useMemo, useRef, useState } from "react";

import type { JoinOptions } from "../hooks/usePeerTalk";
import type { AppConfig } from "../lib/config";
import type { Route } from "../lib/routing";
import { routeHref } from "../lib/routing";
import {
  CameraIcon,
  CameraOffIcon,
  CheckIcon,
  InfoIcon,
  MicIcon,
  MicOffIcon,
  UsersIcon,
} from "./Icons";
import { initials } from "./VideoTile";

export interface LobbyProps {
  joining: boolean;
  config: AppConfig;
  initialRoom: string;
  previewStream: MediaStream | null;
  onPreparePreview(): void;
  onJoin(options: JoinOptions): void;
  onNavigate(route: Route): void;
}

const NAME_STORAGE_KEY = "peertalk.displayName";

export function Lobby({
  joining,
  config,
  initialRoom,
  previewStream,
  onPreparePreview,
  onJoin,
  onNavigate,
}: LobbyProps) {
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
  const previewRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    onPreparePreview();
  }, [onPreparePreview]);

  useEffect(() => {
    if (initialRoom) setRoom(initialRoom);
  }, [initialRoom]);

  // プレビューの MediaStream を video 要素へ結び、ミュート / カメラ OFF を反映する。
  useEffect(() => {
    const video = previewRef.current;
    if (!video) return;
    if (video.srcObject !== previewStream) {
      video.srcObject = previewStream;
    }
    if (previewStream) {
      void video.play().catch(() => undefined);
    }

    for (const track of previewStream?.getAudioTracks() ?? []) {
      track.enabled = mic;
    }
    for (const track of previewStream?.getVideoTracks() ?? []) {
      track.enabled = cam;
    }
  }, [previewStream, mic, cam]);

  const roomIsValid = useMemo(
    () => /^[A-Za-z0-9_-]{1,64}$/.test(room.trim()),
    [room],
  );
  const canJoin = roomIsValid && name.trim().length > 0 && !joining;
  const hasVideo = Boolean(
    previewStream?.getVideoTracks().some((track) => track.readyState === "live"),
  );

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
    <div className="lobby meet-lobby">
      <header className="meet-topbar lobby-topbar">
        <div className="meet-brand">
          <span className="meet-logo" aria-hidden="true">
            <span className="meet-logo-cam" />
          </span>
          <span className="meet-brand-name">PeerTalk</span>
          <span className="meet-brand-sub">ミーティング</span>
        </div>
        <div className="meet-topbar-actions">
          <span className="topbar-chip">
            <UsersIcon size={15} /> 最大 {config.maxPeersPerRoom} 人
          </span>
          <span className="topbar-chip topbar-chip-quiet">P2P メッシュ</span>
        </div>
      </header>

      <main className="lobby-main">
        <section className="lobby-stage" aria-label="カメラプレビュー">
          <div className={`preview-card${cam ? "" : " is-camera-off"}`}>
            <video
              ref={previewRef}
              className={`preview-video${cam && hasVideo ? "" : " is-hidden"}`}
              autoPlay
              playsInline
              muted
            />
            {(!cam || !hasVideo || !previewStream) && (
              <div className="preview-avatar" aria-hidden="true">
                <span>{initials(name.trim() || "あなた")}</span>
              </div>
            )}
            <div className="preview-overlay">
              <span className="preview-name">
                {name.trim() || "あなた"}
                <span className="preview-you">プレビュー</span>
              </span>
              <span className="preview-mic">
                {mic ? <MicIcon size={15} /> : <MicOffIcon size={15} />}
              </span>
            </div>
            {(!hasVideo || !previewStream) && (
              <p className="preview-hint">
                カメラへのアクセスを許可すると、ここに映像が表示されます。
              </p>
            )}
          </div>

          <div className="preview-controls">
            <button
              type="button"
              className={`meet-round${mic ? "" : " meet-round-off"}`}
              onClick={() => setMic((value) => !value)}
              aria-pressed={!mic}
              title={mic ? "マイクをオフにする" : "マイクをオンにする"}
            >
              {mic ? <MicIcon size={20} /> : <MicOffIcon size={20} />}
            </button>
            <button
              type="button"
              className={`meet-round${cam ? "" : " meet-round-off"}`}
              onClick={() => setCam((value) => !value)}
              aria-pressed={!cam}
              title={cam ? "カメラをオフにする" : "カメラをオンにする"}
            >
              {cam ? <CameraIcon size={20} /> : <CameraOffIcon size={20} />}
            </button>
            <span className="preview-controls-label">参加前の設定</span>
          </div>
        </section>

        <section className="lobby-join" aria-label="会議に参加">
          <div className="join-head">
            <h1>ミーティングに参加</h1>
            <p>
              会議室 ID を共有すると、同じ会議室に参加できます。
              アカウント登録は不要です。
            </p>
          </div>

          <form onSubmit={submit} className="join-form">
            <label className="meet-field">
              <span>表示名</span>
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

            <label className="meet-field">
              <span className="meet-field-row">
                会議室 ID
                <button
                  type="button"
                  className="meet-text-button"
                  onClick={() => setRoom(randomRoomId())}
                  disabled={joining}
                  title="新しい会議室 ID を生成"
                >
                  新しい ID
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
                <span className="meet-field-error">
                  英数字・ハイフン・アンダースコア (64 文字以内) で入力してください。
                </span>
              )}
            </label>

            <button type="submit" className="meet-join-button" disabled={!canJoin}>
              {joining ? (
                <>
                  <span className="spinner" /> 接続中…
                </>
              ) : (
                <>
                  <CheckIcon size={18} /> 参加
                </>
              )}
            </button>

            <p className="join-note">
              HTTPS または localhost で開いてください。初回はカメラ・マイクの許可が
              必要です。音声と映像はブラウザ間で直接送受信されます。
            </p>
          </form>

          <div className="join-info">
            <InfoIcon size={16} />
            <span>
              カメラ / マイクを OFF のまま入室しても、あとから ON にできます。
            </span>
          </div>
        </section>
      </main>

      <footer className="meet-footer">
        <div className="footer-links">
          <a
            href={routeHref("terms")}
            onClick={(event) => {
              event.preventDefault();
              onNavigate("terms");
            }}
          >
            利用規約
          </a>
          <span aria-hidden="true">·</span>
          <a
            href={routeHref("privacy")}
            onClick={(event) => {
              event.preventDefault();
              onNavigate("privacy");
            }}
          >
            プライバシーポリシー
          </a>
        </div>
        <span className="footer-note">PeerTalk — P2P video meetings</span>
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
