import { useEffect, useRef } from "react";

import { CameraOffIcon, MicOffIcon } from "./Icons";

export interface VideoTileProps {
  stream: MediaStream | null;
  /** MediaStream の addTrack を検知して再描画するためのカウンタ。 */
  epoch?: number;
  name: string;
  micOn: boolean;
  videoOn: boolean;
  sharing?: boolean;
  isLocal?: boolean;
  connectionState?: RTCPeerConnectionState;
  onPlayBlocked?: () => void;
}

export function VideoTile({
  stream,
  epoch = 0,
  name,
  micOn,
  videoOn,
  sharing = false,
  isLocal = false,
  connectionState,
  onPlayBlocked,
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
      }${showVideo ? "" : " tile-avatar-mode"}`}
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

      {sharing && <div className="tile-badge">画面共有中</div>}

      <div className="tile-footer">
        <div className="tile-name">
          <span>{isLocal ? `${name} (あなた)` : name}</span>
          {!micOn && (
            <span className="tile-mic" title="ミュート中">
              <MicOffIcon size={14} />
            </span>
          )}
        </div>
        {!videoOn && !sharing && (
          <span className="tile-cam-off" title="カメラ OFF">
            <CameraOffIcon size={16} />
          </span>
        )}
      </div>
    </div>
  );
}

function initials(name: string): string {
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
