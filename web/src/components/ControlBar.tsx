import { useEffect, useRef, useState } from "react";

import { LAYOUT_OPTIONS, type LayoutMode } from "../lib/layout";
import {
  CameraIcon,
  CameraOffIcon,
  ChatIcon,
  CheckIcon,
  GridIcon,
  LayoutIcon,
  LeaveIcon,
  MicIcon,
  MicOffIcon,
  ScreenShareIcon,
  SidebarIcon,
  SpotlightIcon,
} from "./Icons";

export interface ControlBarProps {
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  chatOpen: boolean;
  unread: number;
  layout: LayoutMode;
  onToggleMic(): void;
  onToggleCam(): void;
  onToggleShare(): void;
  onToggleChat(): void;
  onLayoutChange(layout: LayoutMode): void;
  onLeave(): void;
}

export function ControlBar({
  micOn,
  camOn,
  sharing,
  chatOpen,
  unread,
  layout,
  onToggleMic,
  onToggleCam,
  onToggleShare,
  onToggleChat,
  onLayoutChange,
  onLeave,
}: ControlBarProps) {
  const [layoutOpen, setLayoutOpen] = useState(false);
  const layoutRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!layoutOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!layoutRef.current?.contains(event.target as Node)) {
        setLayoutOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLayoutOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [layoutOpen]);

  return (
    <div className="control-bar" role="toolbar" aria-label="会議コントロール">
      <button
        type="button"
        className={`control${micOn ? "" : " control-off"}`}
        onClick={onToggleMic}
        aria-pressed={!micOn}
        title={micOn ? "ミュート" : "ミュート解除"}
      >
        {micOn ? <MicIcon /> : <MicOffIcon />}
        <span className="control-label">{micOn ? "ミュート" : "ミュート解除"}</span>
      </button>

      <button
        type="button"
        className={`control${!sharing && !camOn ? " control-off" : ""}`}
        onClick={onToggleCam}
        disabled={sharing}
        aria-pressed={!camOn}
        title={
          sharing
            ? "画面共有中はカメラを切り替えられません"
            : camOn
              ? "カメラを停止"
              : "カメラを開始"
        }
      >
        {camOn || sharing ? <CameraIcon /> : <CameraOffIcon />}
        <span className="control-label">
          {sharing ? "共有中" : camOn ? "カメラ" : "カメラ OFF"}
        </span>
      </button>

      <button
        type="button"
        className={`control${sharing ? " control-active" : ""}`}
        onClick={onToggleShare}
        aria-pressed={sharing}
        title={sharing ? "画面共有を停止" : "画面を共有"}
      >
        <ScreenShareIcon />
        <span className="control-label">{sharing ? "共有を停止" : "画面共有"}</span>
      </button>

      <button
        type="button"
        className={`control${chatOpen ? " control-active" : ""}`}
        onClick={onToggleChat}
        aria-pressed={chatOpen}
        title="チャット"
      >
        <ChatIcon />
        {unread > 0 && !chatOpen && <span className="control-badge">{unread}</span>}
        <span className="control-label">チャット</span>
      </button>

      <div className="control-layout" ref={layoutRef}>
        <button
          type="button"
          className={`control${layoutOpen ? " control-active" : ""}`}
          onClick={() => setLayoutOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={layoutOpen}
          title="レイアウト"
        >
          <LayoutIcon />
          <span className="control-label">レイアウト</span>
        </button>
        {layoutOpen && (
          <div className="layout-menu" role="menu" aria-label="レイアウト">
            <p className="layout-menu-title">レイアウト</p>
            {LAYOUT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={layout === option.id}
                className={`layout-option${layout === option.id ? " is-active" : ""}`}
                onClick={() => {
                  onLayoutChange(option.id);
                  setLayoutOpen(false);
                }}
              >
                <span className="layout-option-icon">
                  <LayoutOptionIcon mode={option.id} />
                </span>
                <span className="layout-option-text">
                  <span className="layout-option-label">{option.label}</span>
                  <span className="layout-option-desc">{option.description}</span>
                </span>
                {layout === option.id && (
                  <span className="layout-option-check">
                    <CheckIcon size={16} />
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="control-spacer" />

      <button
        type="button"
        className="control control-danger"
        onClick={onLeave}
        title="退出"
      >
        <LeaveIcon />
        <span className="control-label">退出</span>
      </button>
    </div>
  );
}

function LayoutOptionIcon({ mode }: { mode: LayoutMode }) {
  switch (mode) {
    case "tile":
      return <GridIcon size={19} />;
    case "spotlight":
      return <SpotlightIcon size={19} />;
    case "sidebar":
      return <SidebarIcon size={19} />;
    default:
      return <LayoutIcon size={19} />;
  }
}
