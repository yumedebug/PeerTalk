import { useEffect, useRef, useState } from "react";

import type { ChatEntry, PeerView } from "../hooks/usePeerTalk";
import { CloseIcon, MicOffIcon, SendIcon } from "./Icons";

export interface ChatPanelProps {
  messages: ChatEntry[];
  selfId: string | null;
  selfName: string;
  peers: PeerView[];
  chatMaxLength: number;
  onSend(text: string): void;
  onClose(): void;
}

export function ChatPanel({
  messages,
  selfId,
  selfName,
  peers,
  chatMaxLength,
  onSend,
  onClose,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = listRef.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages.length]);

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  };

  return (
    <aside className="chat-panel" aria-label="チャットと参加者">
      <div className="chat-head">
        <div>
          <h2>チャット</h2>
          <p className="chat-subtitle">参加者 {peers.length + 1} 人</p>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="チャットを閉じる"
        >
          <CloseIcon size={18} />
        </button>
      </div>

      <div className="participant-strip" aria-label="参加者一覧">
        <span className="participant-chip participant-chip-self">
          {selfName || "あなた"}
        </span>
        {peers.map((peer) => (
          <span
            key={peer.info.id}
            className={`participant-chip${peer.info.mic ? "" : " is-muted"}`}
            title={`${peer.info.name}${peer.info.mic ? "" : " (ミュート中)"}`}
          >
            {peer.info.name}
            {!peer.info.mic && <MicOffIcon size={12} />}
          </span>
        ))}
      </div>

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
    </aside>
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
