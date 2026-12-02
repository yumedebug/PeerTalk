import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { UsePeerTalk } from "../hooks/usePeerTalk";
import { useActiveSpeaker } from "../hooks/useActiveSpeaker";
import {
  DEFAULT_LAYOUT,
  isLayoutMode,
  type LayoutMode,
} from "../lib/layout";
import { navigate, type Route } from "../lib/routing";
import { ControlBar } from "./ControlBar";
import {
  CheckIcon,
  CopyIcon,
  InfoIcon,
  UsersIcon,
  ChatIcon,
} from "./Icons";
import { SidePanel, type PanelTab } from "./SidePanel";
import { VideoTile } from "./VideoTile";

const LAYOUT_STORAGE_KEY = "peertalk.layout";

interface StageParticipant {
  id: string;
  name: string;
  stream: MediaStream | null;
  epoch: number;
  micOn: boolean;
  videoOn: boolean;
  sharing: boolean;
  hand: boolean;
  isLocal: boolean;
  connectionState?: RTCPeerConnectionState;
}

export function Room({ session }: { session: UsePeerTalk }) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>("chat");
  const [unread, setUnread] = useState(0);
  const [copied, setCopied] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const [now, setNow] = useState(() => Date.now());
  const [layout, setLayout] = useState<LayoutMode>(() => {
    try {
      const stored = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
      return isLayoutMode(stored) ? stored : DEFAULT_LAYOUT;
    } catch {
      return DEFAULT_LAYOUT;
    }
  });
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  const previousMessageCount = useRef(session.messages.length);
  const copyTimer = useRef<number | null>(null);

  const participants = useMemo<StageParticipant[]>(() => {
    const local: StageParticipant = {
      id: "local",
      name: session.selfName || "あなた",
      stream: session.previewStream,
      epoch: 0,
      micOn: session.micOn,
      videoOn: session.camOn || session.sharing,
      sharing: session.sharing,
      hand: session.hand,
      isLocal: true,
      connectionState: "connected",
    };

    const remotes = Object.values(session.peers)
      .sort((a, b) => a.info.name.localeCompare(b.info.name, "ja"))
      .map<StageParticipant>((peer) => ({
        id: peer.info.id,
        name: peer.info.name,
        stream: peer.stream,
        epoch: peer.epoch,
        micOn: peer.info.mic,
        videoOn: peer.info.cam || peer.info.sharing,
        sharing: peer.info.sharing,
        hand: peer.info.hand,
        isLocal: false,
        connectionState: peer.connectionState,
      }));

    return [local, ...remotes];
  }, [
    session.selfName,
    session.previewStream,
    session.micOn,
    session.camOn,
    session.sharing,
    session.hand,
    session.peers,
  ]);

  const remoteParticipants = useMemo(
    () => participants.filter((participant) => !participant.isLocal),
    [participants],
  );

  const remotePeers = useMemo(
    () =>
      Object.values(session.peers).sort((a, b) =>
        a.info.name.localeCompare(b.info.name, "ja"),
      ),
    [session.peers],
  );

  const speakerSources = useMemo(
    () =>
      participants.map((participant) => ({
        id: participant.id,
        stream: participant.isLocal ? session.localStream : participant.stream,
        muted: !participant.micOn,
        epoch: participant.epoch,
      })),
    [participants, session.localStream],
  );
  const speaking = useActiveSpeaker(speakerSources);

  const pinned =
    participants.find((participant) => participant.id === pinnedId) ?? null;
  const sharer = participants.find((participant) => participant.sharing) ?? null;

  // ピン留め / 画面共有があるときは Meet と同じ「大きく 1 人 + 右側に一覧」。
  // 明示的にタイルを選んでいても、ピン留め中はフォーカス表示を優先する。
  const resolvedLayout: Exclude<LayoutMode, "auto"> = pinned || sharer
    ? "sidebar"
    : layout === "auto"
      ? "tile"
      : layout;

  const focusCandidate =
    pinned ??
    sharer ??
    (resolvedLayout === "tile"
      ? null
      : remoteParticipants[0] ?? participants[0] ?? null);
  const others = focusCandidate
    ? participants.filter((participant) => participant.id !== focusCandidate.id)
    : [];

  const inviteUrl = useMemo(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", session.roomId);
    return url.toString();
  }, [session.roomId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    } catch {
      // ストレージが使えない環境ではセッション内だけ保持する。
    }
  }, [layout]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (session.reactions.length === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [session.reactions.length]);

  useEffect(() => {
    if (!pinnedId || pinnedId === "local") return;
    if (!session.peers[pinnedId]) setPinnedId(null);
  }, [pinnedId, session.peers]);

  useEffect(() => {
    const current = session.messages.length;
    const previous = previousMessageCount.current;
    previousMessageCount.current = current;
    if (current > previous && !(panelOpen && panelTab === "chat")) {
      setUnread((value) => value + (current - previous));
    }
  }, [session.messages.length, panelOpen, panelTab]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const copyInvite = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 2200);
    } catch {
      window.prompt("招待リンクをコピーしてください", inviteUrl);
    }
  }, [inviteUrl]);

  const openPanel = useCallback((tab: PanelTab) => {
    setPanelOpen(true);
    setPanelTab(tab);
    if (tab === "chat") setUnread(0);
  }, []);

  const toggleChat = useCallback(() => {
    if (panelOpen && panelTab === "chat") {
      setPanelOpen(false);
      return;
    }
    openPanel("chat");
  }, [openPanel, panelOpen, panelTab]);

  const changePanelTab = useCallback((tab: PanelTab) => {
    setPanelTab(tab);
    if (tab === "chat") setUnread(0);
  }, []);

  const togglePin = useCallback(
    (id: string) => {
      setPinnedId((current) => (current === id ? null : id));
    },
    [],
  );

  const enableAudio = useCallback(() => {
    document.querySelectorAll("video").forEach((video) => {
      void video.play().catch(() => undefined);
    });
    setAudioBlocked(false);
  }, []);

  const handlePlayBlocked = useCallback(() => setAudioBlocked(true), []);

  const onNavigate = useCallback((route: Route) => navigate(route), []);
  const recentReactions = session.reactions.filter(
    (reaction) => now - reaction.sentAt < 3600,
  );

  const renderTile = (
    participant: StageParticipant,
    options: { compact?: boolean; featured?: boolean } = {},
  ) => (
    <VideoTile
      key={participant.id}
      id={participant.id}
      stream={participant.stream}
      epoch={participant.epoch}
      name={participant.name}
      micOn={participant.micOn}
      videoOn={participant.videoOn}
      sharing={participant.sharing}
      hand={participant.hand}
      speaking={speaking.has(participant.id)}
      isLocal={participant.isLocal}
      connectionState={participant.connectionState}
      onPlayBlocked={handlePlayBlocked}
      pinned={participant.id === pinnedId}
      onTogglePin={togglePin}
      compact={options.compact}
      featured={options.featured}
    />
  );

  return (
    <div className="meet-room">
      <header className="meet-topbar room-topbar">
        <div className="meet-brand">
          <span className="meet-logo" aria-hidden="true">
            <span className="meet-logo-cam" />
          </span>
          <span className="meet-brand-name">PeerTalk</span>
        </div>

        <div className="room-heading">
          <span className="room-heading-title">ミーティング</span>
          <span className="room-heading-id" title={`会議室 ID: ${session.roomId}`}>
            {session.roomId}
          </span>
          <button
            type="button"
            className={`room-copy${copied ? " is-copied" : ""}`}
            onClick={() => void copyInvite()}
            title="招待リンクをコピー"
          >
            {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
            <span>{copied ? "コピーしました" : "招待リンク"}</span>
          </button>
        </div>

        <div className="meet-topbar-actions">
          <time className="room-clock" dateTime={clock.toISOString()}>
            {clock.toLocaleTimeString("ja-JP", {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
          <span className="topbar-chip" title="メディアはブラウザ間で直接送受信されます">
            P2P
          </span>
        </div>
      </header>

      {audioBlocked && (
        <button type="button" className="audio-unlock" onClick={enableAudio}>
          クリックして音声を有効にしてください
        </button>
      )}

      <div className={`room-body${panelOpen ? " panel-open" : ""}`}>
        <main className={`stage stage-${resolvedLayout}`}>
          {resolvedLayout === "tile" ? (
            <div
              className="video-grid"
              data-count={Math.min(participants.length, 6)}
            >
              {participants.map((participant) => renderTile(participant))}

              {remoteParticipants.length === 0 && (
                <div className="waiting-card">
                  <div className="waiting-icon">
                    <UsersIcon size={26} />
                  </div>
                  <h2>参加者を待っています</h2>
                  <p>
                    招待リンクを共有すると、同じ会議室に参加できます。
                    <br />
                    音声と映像はブラウザ間で直接接続されます。
                  </p>
                  <button
                    type="button"
                    className="meet-outline-button"
                    onClick={() => void copyInvite()}
                  >
                    {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
                    {copied ? "コピーしました" : "招待リンクをコピー"}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className={`focus-layout focus-${resolvedLayout}`}>
              {focusCandidate && (
                <div className="focus-main">
                  {renderTile(focusCandidate, { featured: true })}
                </div>
              )}
              {others.length > 0 && (
                <div
                  className={`filmstrip filmstrip-${resolvedLayout}`}
                  aria-label="ほかの参加者"
                >
                  {others.map((participant) =>
                    renderTile(participant, { compact: true }),
                  )}
                </div>
              )}
            </div>
          )}
        </main>

        {panelOpen && (
          <SidePanel
            tab={panelTab}
            onTabChange={changePanelTab}
            messages={session.messages}
            selfId={session.selfId}
            selfName={session.selfName}
            selfMicOn={session.micOn}
            selfCamOn={session.camOn}
            selfSharing={session.sharing}
            selfHand={session.hand}
            peers={remotePeers}
            chatMaxLength={session.config.chatMaxLength}
            pinnedId={pinnedId}
            layout={layout}
            roomId={session.roomId}
            inviteUrl={inviteUrl}
            copied={copied}
            onTogglePin={togglePin}
            onLayoutChange={setLayout}
            onSend={session.sendChat}
            onCopyInvite={() => void copyInvite()}
            onNavigate={onNavigate}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>

      {recentReactions.length > 0 && (
        <div className="reaction-stage" aria-live="polite" aria-label="リアクション">
          {recentReactions.map((reaction) => (
            <div className="reaction-bubble" key={reaction.key}>
              <span className="reaction-emoji">{reaction.emoji}</span>
              <span className="reaction-name">{reaction.fromName}</span>
            </div>
          ))}
        </div>
      )}

      <div className="room-quick-actions" aria-label="会議パネル">
        <button
          type="button"
          className={`quick-action${panelOpen && panelTab === "people" ? " is-active" : ""}`}
          onClick={() =>
            panelOpen && panelTab === "people"
              ? setPanelOpen(false)
              : openPanel("people")
          }
          title="参加者を表示"
          aria-label="参加者を表示"
        >
          <UsersIcon size={20} />
          <span className="quick-count">{remoteParticipants.length + 1}</span>
        </button>
        <button
          type="button"
          className={`quick-action${panelOpen && panelTab === "chat" ? " is-active" : ""}`}
          onClick={() =>
            panelOpen && panelTab === "chat"
              ? setPanelOpen(false)
              : openPanel("chat")
          }
          title="チャットを開く"
          aria-label="チャットを開く"
        >
          <ChatIcon size={20} />
          {unread > 0 && !(panelOpen && panelTab === "chat") && (
            <span className="quick-badge">{unread}</span>
          )}
        </button>
        <button
          type="button"
          className={`quick-action${panelOpen && panelTab === "details" ? " is-active" : ""}`}
          onClick={() =>
            panelOpen && panelTab === "details"
              ? setPanelOpen(false)
              : openPanel("details")
          }
          title="会議の詳細"
          aria-label="会議の詳細"
        >
          <InfoIcon size={20} />
        </button>
      </div>

      <ControlBar
        micOn={session.micOn}
        camOn={session.camOn}
        sharing={session.sharing}
        hand={session.hand}
        chatOpen={panelOpen && panelTab === "chat"}
        unread={unread}
        onToggleMic={session.toggleMic}
        onToggleCam={session.toggleCam}
        onToggleShare={() => void session.toggleShare()}
        onToggleHand={session.toggleHand}
        onToggleChat={toggleChat}
        onSendReaction={session.sendReaction}
        onLeave={session.leave}
      />
    </div>
  );
}
