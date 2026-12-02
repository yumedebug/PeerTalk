import { useEffect, useRef, useState } from "react";

import { REACTIONS } from "../lib/reactions";
import {
  CameraIcon,
  CameraOffIcon,
  ChatIcon,
  HandIcon,
  LeaveIcon,
  MicIcon,
  MicOffIcon,
  ReactionIcon,
  ScreenShareIcon,
} from "./Icons";

export interface ControlBarProps {
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  hand: boolean;
  chatOpen: boolean;
  unread: number;
  onToggleMic(): void;
  onToggleCam(): void;
  onToggleShare(): void;
  onToggleHand(): void;
  onToggleChat(): void;
  onSendReaction(emoji: string): void;
  onLeave(): void;
}

export function ControlBar({
  micOn,
  camOn,
  sharing,
  hand,
  chatOpen,
  unread,
  onToggleMic,
  onToggleCam,
  onToggleShare,
  onToggleHand,
  onToggleChat,
  onSendReaction,
  onLeave,
}: ControlBarProps) {
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const reactionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!reactionsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!reactionRef.current?.contains(event.target as Node)) {
        setReactionsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setReactionsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [reactionsOpen]);

  return (
    <div className="meet-controls-wrap">
      <div className="meet-controls" role="toolbar" aria-label="会議コントロール">
        <ControlButton
          label={micOn ? "マイク" : "ミュート中"}
          tooltip={micOn ? "マイクをオフにする" : "マイクをオンにする"}
          off={!micOn}
          onClick={onToggleMic}
        >
          {micOn ? <MicIcon /> : <MicOffIcon />}
        </ControlButton>

        <ControlButton
          label={sharing ? "共有中" : camOn ? "カメラ" : "カメラ OFF"}
          tooltip={
            sharing
              ? "画面共有中はカメラを切り替えられません"
              : camOn
                ? "カメラをオフにする"
                : "カメラをオンにする"
          }
          off={!camOn && !sharing}
          active={sharing}
          disabled={sharing}
          onClick={onToggleCam}
        >
          {camOn || sharing ? <CameraIcon /> : <CameraOffIcon />}
        </ControlButton>

        <ControlButton
          label={sharing ? "停止" : "画面共有"}
          tooltip={sharing ? "画面共有を停止" : "画面を共有"}
          active={sharing}
          onClick={onToggleShare}
        >
          <ScreenShareIcon />
        </ControlButton>

        <div className="meet-control-reaction" ref={reactionRef}>
          <ControlButton
            label="リアクション"
            tooltip="リアクションを送る"
            active={reactionsOpen}
            onClick={() => setReactionsOpen((open) => !open)}
          >
            <ReactionIcon />
          </ControlButton>
          {reactionsOpen && (
            <div className="reaction-picker" role="menu" aria-label="リアクション">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  role="menuitem"
                  className="reaction-option"
                  onClick={() => {
                    onSendReaction(emoji);
                    setReactionsOpen(false);
                  }}
                  title={`${emoji} を送る`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        <ControlButton
          label={hand ? "手を下げる" : "挙手"}
          tooltip={hand ? "挙手を取り消す" : "挙手する"}
          active={hand}
          onClick={onToggleHand}
        >
          <HandIcon />
        </ControlButton>

        <ControlButton
          label="チャット"
          tooltip="チャットを開く"
          active={chatOpen}
          onClick={onToggleChat}
          badge={unread > 0 && !chatOpen ? unread : undefined}
        >
          <ChatIcon />
        </ControlButton>

        <button
          type="button"
          className="meet-leave"
          onClick={onLeave}
          title="会議から退出"
          aria-label="会議から退出"
        >
          <LeaveIcon size={20} />
          <span>退出</span>
        </button>
      </div>
    </div>
  );
}

interface ControlButtonProps {
  label: string;
  tooltip: string;
  off?: boolean;
  active?: boolean;
  disabled?: boolean;
  badge?: number;
  onClick(): void;
  children: React.ReactNode;
}

function ControlButton({
  label,
  tooltip,
  off = false,
  active = false,
  disabled = false,
  badge,
  onClick,
  children,
}: ControlButtonProps) {
  return (
    <button
      type="button"
      className={`meet-control${off ? " is-off" : ""}${
        active ? " is-active" : ""
      }`}
      onClick={onClick}
      disabled={disabled}
      title={tooltip}
      aria-label={tooltip}
      aria-pressed={active}
      data-tooltip={tooltip}
    >
      <span className="meet-control-icon">
        {children}
        {badge !== undefined && <span className="meet-control-badge">{badge}</span>}
      </span>
      <span className="meet-control-label">{label}</span>
    </button>
  );
}
