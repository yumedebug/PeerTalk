import { useEffect, useRef } from "react";

import { HandIcon, MicOffIcon, PinIcon, ScreenShareIcon } from "./Icons";

export interface VideoTileProps {
  /** 固定・スポットライトの対象を識別する ID。 */
  id?: string;
  stream: MediaStream | null;
  /** MediaStream の addTrack を検知して再描画するためのカウンタ。 */
  epoch?: number;
  name: string;
  micOn: boolean;
  videoOn: boolean;
  sharing?: boolean;
  hand?: boolean;
  speaking?: boolean;
  isLocal?: boolean;
  connectionState?: RTCPeerConnectionState;
  onPlayBlocked?: () => void;
  pinned?: boolean;
  onTogglePin?: (id: string) => void;
  /** サイドレールなど小さく表示するタイル。 */
  compact?: boolean;
  /** スポットライト / サイドバーのメイン表示。 */
  featured?: boolean;
}

export function VideoTile({
  id = "",
  stream,
  epoch = 0,
  name,
  micOn,
  videoOn,
  sharing = false,
  hand = false,
  speaking = false,
  isLocal = false,
  connectionState,
  onPlayBlocked,
  pinned = false,
  onTogglePin,
  compact = false,
  featured = false,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const hasVideoTrack =
    !!stream && stream.getVideoTracks().some((track) => track.readyState === "live");
  const showVideo = hasVideoTrack && videoOn;

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !stream) return;
    if (element.srcObject !== stream) {
      element.srcObject = stream;
    }
    if (!showVideo) return;
    const promise = element.play();
    if (promise) {
      promise.catch(() => onPlayBlocked?.());
    }
  }, [stream, epoch, showVideo, onPlayBlocked]);

  const connectionLabel =
    connectionState === "connecting" || connectionState === "new"
      ? "接続中…"
      : connectionState === "failed"
        ? "接続に失敗しました"
        : connectionState === "disconnected"
          ? "接続が不安定です"
          : null;

  return (
    <div
      className={`tile${isLocal ? " tile-local" : ""}${
        sharing ? " tile-sharing" : ""
      }${showVideo ? "" : " tile-avatar-mode"}${
        compact ? " tile-compact" : ""
      }${featured ? " tile-featured" : ""}${pinned ? " is-pinned" : ""}${
        speaking ? " is-speaking" : ""
      }`}
    >
      <video
        ref={videoRef}
        className={`tile-video${showVideo ? "" : " is-hidden"}${
          isLocal && !sharing ? " mirror" : ""
        }`}
        autoPlay
        playsInline
        muted={isLocal}
      />

      {!showVideo && (
        <div className="tile-avatar" aria-hidden="true">
          <span>{initials(name)}</span>
        </div>
      )}

      {connectionLabel && (
        <div className="tile-status">
          <span className="tile-status-dot" />
          {connectionLabel}
        </div>
      )}

      {onTogglePin && (
        <button
          type="button"
          className={`tile-pin${pinned ? " is-pinned" : ""}`}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePin(id);
          }}
          aria-pressed={pinned}
          aria-label={pinned ? `${name}の固定を解除` : `${name}を固定`}
          title={pinned ? "固定を解除" : "この参加者を固定"}
        >
          <PinIcon size={compact ? 13 : 15} />
        </button>
      )}

      <div className="tile-badges">
        {hand && (
          <span className="tile-hand" title="挙手中">
            <HandIcon size={compact ? 13 : 15} />
          </span>
        )}
        {!micOn && (
          <span className="tile-mic" title="ミュート中">
            <MicOffIcon size={compact ? 13 : 15} />
          </span>
        )}
      </div>

      {sharing && (
        <span className="tile-badge" title="画面共有中">
          <ScreenShareIcon size={compact ? 12 : 14} />
          {!compact && "画面共有中"}
        </span>
      )}

      <div className="tile-footer">
        <span className="tile-name" title={name}>
          {name}
          {isLocal && <span className="tile-you">(あなた)</span>}
        </span>
      </div>
    </div>
  );
}

export function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  // 日本語などマルチバイト文字は先頭 1 文字、ラテン文字は先頭 2 文字。
  if (/^[\x20-\x7e]+$/.test(trimmed)) {
    const words = trimmed.split(/\s+/);
    if (words.length >= 2) {
      return (words[0][0] + words[1][0]).toUpperCase();
    }
    return trimmed.slice(0, 2).toUpperCase();
  }
  return Array.from(trimmed)[0] ?? "?";
}
