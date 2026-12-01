import {
  CameraIcon,
  CameraOffIcon,
  ChatIcon,
  LeaveIcon,
  MicIcon,
  MicOffIcon,
  ScreenShareIcon,
} from "./Icons";

export interface ControlBarProps {
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  chatOpen: boolean;
  unread: number;
  onToggleMic(): void;
  onToggleCam(): void;
  onToggleShare(): void;
  onToggleChat(): void;
  onLeave(): void;
}

export function ControlBar({
  micOn,
  camOn,
  sharing,
  chatOpen,
  unread,
  onToggleMic,
  onToggleCam,
  onToggleShare,
  onToggleChat,
  onLeave,
}: ControlBarProps) {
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
