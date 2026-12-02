import { useEffect, useRef, useState } from "react";

import type { ChatEntry, PeerView } from "../hooks/usePeerTalk";
import {
  ChatIcon,
  CloseIcon,
  MicOffIcon,
  PinIcon,
  SendIcon,
  UsersIcon,
} from "./Icons";
import { initials } from "./VideoTile";

export type PanelTab = "chat" | "people";

export interface ChatPanelProps {
  tab: PanelTab;
  onTabChange(tab: PanelTab): void;
  messages: ChatEntry[];
  selfId: string | null;
  selfName: string;
  selfMicOn: boolean;
  selfCamOn: boolean;
  selfSharing: boolean;
  peers: PeerView[];
  chatMaxLength: number;
  pinnedId: string | null;
  onTogglePin(id: string): void;
  onSend(text: string): void;
  onClose(): void;
}

export function ChatPanel({
  tab,
  onTabChange,
  messages,
  selfId,
  selfName,
  selfMicOn,
  selfCamOn,
  selfSharing,
  peers,
  chatMaxLength,
  pinnedId,
  onTogglePin,
  onSend,
  onClose,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tab !== "chat") return;
    const element = listRef.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages.length, tab]);

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  };

  return (
    <aside className="chat-panel" aria-label="チャットと参加者">
      <div className="panel-head">
        <div className="panel-tabs" role="tablist" aria-label="サイドパネル">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "chat"}
            className={`panel-tab${tab === "chat" ? " is-active" : ""}`}
            onClick={() => onTabChange("chat")}
          >
            <ChatIcon size={16} />
            チャット
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "people"}
            className={`panel-tab${tab === "people" ? " is-active" : ""}`}
            onClick={() => onTabChange("people")}
          >
            <UsersIcon size={16} />
            参加者
            <span className="panel-tab-count">{peers.length + 1}</span>
          </button>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="サイドパネルを閉じる"
        >
          <CloseIcon size={18} />
        </button>
      </div>

      {tab === "people" ? (
        <div className="people-panel" role="tabpanel" aria-label="参加者一覧">
          <p className="people-hint">
            ピン留めすると、その参加者をスポットライト表示できます。
          </p>
          <div className="people-list">
            <PersonRow
              id="local"
              name={`${selfName || "あなた"} (あなた)`}
              micOn={selfMicOn}
              camOn={selfCamOn}
              sharing={selfSharing}
              pinned={pinnedId === "local"}
              onTogglePin={onTogglePin}
            />
            {peers.map((peer) => (
              <PersonRow
                key={peer.info.id}
                id={peer.info.id}
                name={peer.info.name}
                micOn={peer.info.mic}
                camOn={peer.info.cam}
                sharing={peer.info.sharing}
                pinned={pinnedId === peer.info.id}
                onTogglePin={onTogglePin}
              />
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="chat-list" ref={listRef}>
            {messages.length === 0 && (
              <div className="chat-empty">
                <p>まだメッセージはありません。</p>
                <p className="muted">
                  会議のメモやリンク共有に使えます。メッセージは保存されません。
                </p>
              </div>
            )}
            {messages.map((message) => {
              const mine = message.from === selfId;
              return (
                <div
                  key={message.key}
                  className={`chat-message${mine ? " is-mine" : ""}`}
                >
                  <div className="chat-meta">
                    <span className="chat-author">
                      {mine ? "あなた" : message.fromName}
                    </span>
                    <time dateTime={new Date(message.sentAt).toISOString()}>
                      {formatTime(message.sentAt)}
                    </time>
                  </div>
                  <div className="chat-bubble">{message.text}</div>
                </div>
              );
            })}
          </div>

          <form
            className="chat-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  submit();
                }
              }}
              placeholder="メッセージを入力 (Enter で送信)"
              rows={2}
              maxLength={chatMaxLength}
              aria-label="チャットメッセージ"
            />
            <div className="chat-composer-row">
              <span className="chat-counter">
                {draft.length}/{chatMaxLength}
              </span>
              <button
                type="submit"
                className="send-button"
                disabled={!draft.trim()}
                aria-label="送信"
              >
                <SendIcon size={18} />
              </button>
            </div>
          </form>
        </>
      )}
    </aside>
  );
}

interface PersonRowProps {
  id: string;
  name: string;
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  pinned: boolean;
  onTogglePin(id: string): void;
}

function PersonRow({
  id,
  name,
  micOn,
  camOn,
  sharing,
  pinned,
  onTogglePin,
}: PersonRowProps) {
  const state = sharing
    ? "画面共有中"
    : !camOn
      ? "カメラ OFF"
      : micOn
        ? "参加中"
        : "ミュート中";

  return (
    <div className={`person-row${pinned ? " is-pinned" : ""}`}>
      <span className="person-avatar" aria-hidden="true">
        {initials(name)}
      </span>
      <span className="person-meta">
        <span className="person-name">{name}</span>
        <span className={`person-state${!micOn ? " is-muted" : ""}`}>
          {!micOn && <MicOffIcon size={12} />}
          {state}
        </span>
      </span>
      <button
        type="button"
        className={`person-pin${pinned ? " is-pinned" : ""}`}
        onClick={() => onTogglePin(id)}
        aria-pressed={pinned}
        aria-label={pinned ? `${name}の固定を解除` : `${name}を固定`}
        title={pinned ? "固定を解除" : "この参加者を固定"}
      >
        <PinIcon size={15} />
      </button>
    </div>
  );
}

function formatTime(sentAt: number): string {
  try {
    return new Date(sentAt).toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}
