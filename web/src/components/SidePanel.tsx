import { useEffect, useRef, useState } from "react";

import type { ChatEntry, PeerView } from "../hooks/usePeerTalk";
import type { LayoutMode } from "../lib/layout";
import { LAYOUT_OPTIONS } from "../lib/layout";
import type { Route } from "../lib/routing";
import { routeHref } from "../lib/routing";
import {
  ChatIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  HandIcon,
  InfoIcon,
  MicOffIcon,
  PinIcon,
  SendIcon,
  UsersIcon,
} from "./Icons";
import { initials } from "./VideoTile";

export type PanelTab = "chat" | "people" | "details";

export interface SidePanelProps {
  tab: PanelTab;
  onTabChange(tab: PanelTab): void;
  messages: ChatEntry[];
  selfId: string | null;
  selfName: string;
  selfMicOn: boolean;
  selfCamOn: boolean;
  selfSharing: boolean;
  selfHand: boolean;
  peers: PeerView[];
  chatMaxLength: number;
  pinnedId: string | null;
  layout: LayoutMode;
  roomId: string;
  inviteUrl: string;
  copied: boolean;
  onTogglePin(id: string): void;
  onLayoutChange(layout: LayoutMode): void;
  onSend(text: string): void;
  onCopyInvite(): void;
  onNavigate(route: Route): void;
  onClose(): void;
}

export function SidePanel({
  tab,
  onTabChange,
  messages,
  selfId,
  selfName,
  selfMicOn,
  selfCamOn,
  selfSharing,
  selfHand,
  peers,
  chatMaxLength,
  pinnedId,
  layout,
  roomId,
  inviteUrl,
  copied,
  onTogglePin,
  onLayoutChange,
  onSend,
  onCopyInvite,
  onNavigate,
  onClose,
}: SidePanelProps) {
  return (
    <aside className="side-panel" aria-label="会議のサイドパネル">
      <div className="side-panel-head">
        <div className="side-tabs" role="tablist" aria-label="サイドパネル">
          <TabButton
            tab="chat"
            active={tab}
            onClick={onTabChange}
            icon={<ChatIcon size={17} />}
            label="チャット"
          />
          <TabButton
            tab="people"
            active={tab}
            onClick={onTabChange}
            icon={<UsersIcon size={17} />}
            label="参加者"
            count={peers.length + 1}
          />
          <TabButton
            tab="details"
            active={tab}
            onClick={onTabChange}
            icon={<InfoIcon size={17} />}
            label="詳細"
          />
        </div>
        <button
          type="button"
          className="panel-close"
          onClick={onClose}
          aria-label="サイドパネルを閉じる"
          title="閉じる"
        >
          <CloseIcon size={18} />
        </button>
      </div>

      {tab === "people" && (
        <PeopleTab
          selfName={selfName}
          selfMicOn={selfMicOn}
          selfCamOn={selfCamOn}
          selfSharing={selfSharing}
          selfHand={selfHand}
          peers={peers}
          pinnedId={pinnedId}
          onTogglePin={onTogglePin}
        />
      )}
      {tab === "chat" && (
        <ChatTab
          messages={messages}
          selfId={selfId}
          chatMaxLength={chatMaxLength}
          onSend={onSend}
        />
      )}
      {tab === "details" && (
        <DetailsTab
          roomId={roomId}
          inviteUrl={inviteUrl}
          copied={copied}
          participantCount={peers.length + 1}
          layout={layout}
          onLayoutChange={onLayoutChange}
          onCopyInvite={onCopyInvite}
          onNavigate={onNavigate}
        />
      )}
    </aside>
  );
}

function TabButton({
  tab,
  active,
  icon,
  label,
  count,
  onClick,
}: {
  tab: PanelTab;
  active: PanelTab;
  icon: React.ReactNode;
  label: string;
  count?: number;
  onClick(tab: PanelTab): void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active === tab}
      className={`side-tab${active === tab ? " is-active" : ""}`}
      onClick={() => onClick(tab)}
      title={label}
    >
      {icon}
      <span>{label}</span>
      {count !== undefined && <span className="side-tab-count">{count}</span>}
    </button>
  );
}

function PeopleTab({
  selfName,
  selfMicOn,
  selfCamOn,
  selfSharing,
  selfHand,
  peers,
  pinnedId,
  onTogglePin,
}: {
  selfName: string;
  selfMicOn: boolean;
  selfCamOn: boolean;
  selfSharing: boolean;
  selfHand: boolean;
  peers: PeerView[];
  pinnedId: string | null;
  onTogglePin(id: string): void;
}) {
  return (
    <div className="people-panel" role="tabpanel" aria-label="参加者一覧">
      <p className="panel-hint">
        ピン留めすると、その参加者を大きく表示できます。
      </p>
      <div className="people-list">
        <PersonRow
          id="local"
          name={selfName || "あなた"}
          isLocal
          micOn={selfMicOn}
          camOn={selfCamOn}
          sharing={selfSharing}
          hand={selfHand}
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
            hand={peer.info.hand}
            pinned={pinnedId === peer.info.id}
            onTogglePin={onTogglePin}
          />
        ))}
      </div>
    </div>
  );
}

function PersonRow({
  id,
  name,
  isLocal = false,
  micOn,
  camOn,
  sharing,
  hand,
  pinned,
  onTogglePin,
}: {
  id: string;
  name: string;
  isLocal?: boolean;
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  hand: boolean;
  pinned: boolean;
  onTogglePin(id: string): void;
}) {
  const state = sharing
    ? "画面共有中"
    : hand
      ? "挙手中"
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
        <span className="person-name">
          {name}
          {isLocal && <span className="person-you">(あなた)</span>}
        </span>
        <span
          className={`person-state${!micOn ? " is-muted" : ""}${
            hand ? " is-hand" : ""
          }`}
        >
          {hand && <HandIcon size={12} />}
          {!micOn && !hand && <MicOffIcon size={12} />}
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

function ChatTab({
  messages,
  selfId,
  chatMaxLength,
  onSend,
}: {
  messages: ChatEntry[];
  selfId: string | null;
  chatMaxLength: number;
  onSend(text: string): void;
}) {
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  };

  return (
    <>
      <div className="chat-list" ref={listRef} role="tabpanel" aria-label="チャット">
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
            title="送信"
          >
            <SendIcon size={18} />
          </button>
        </div>
      </form>
    </>
  );
}

function DetailsTab({
  roomId,
  inviteUrl,
  copied,
  participantCount,
  layout,
  onLayoutChange,
  onCopyInvite,
  onNavigate,
}: {
  roomId: string;
  inviteUrl: string;
  copied: boolean;
  participantCount: number;
  layout: LayoutMode;
  onLayoutChange(layout: LayoutMode): void;
  onCopyInvite(): void;
  onNavigate(route: Route): void;
}) {
  return (
    <div className="details-panel" role="tabpanel" aria-label="会議の詳細">
      <section className="details-section">
        <h3>このミーティング</h3>
        <dl className="details-list">
          <div>
            <dt>会議室 ID</dt>
            <dd>{roomId}</dd>
          </div>
          <div>
            <dt>参加者</dt>
            <dd>{participantCount} 人</dd>
          </div>
          <div>
            <dt>接続方式</dt>
            <dd>P2P メッシュ</dd>
          </div>
        </dl>
        <button type="button" className="details-button" onClick={onCopyInvite}>
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
          {copied ? "コピーしました" : "招待リンクをコピー"}
        </button>
        <p className="details-invite" title={inviteUrl}>
          {inviteUrl}
        </p>
      </section>

      <section className="details-section">
        <h3>レイアウト</h3>
        <div className="layout-options">
          {LAYOUT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`layout-choice${layout === option.id ? " is-active" : ""}`}
              onClick={() => onLayoutChange(option.id)}
              aria-pressed={layout === option.id}
              title={option.description}
            >
              <span className="layout-choice-label">{option.label}</span>
              <span className="layout-choice-desc">{option.description}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="details-section">
        <h3>PeerTalk について</h3>
        <p className="details-note">
          音声と映像はブラウザ間で直接送受信されます。チャットとリアクションは
          シグナリングサーバーを経由し、保存されません。
        </p>
        <div className="details-links">
          <a
            href={routeHref("terms")}
            onClick={(event) => {
              event.preventDefault();
              onNavigate("terms");
            }}
          >
            利用規約
          </a>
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
      </section>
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
