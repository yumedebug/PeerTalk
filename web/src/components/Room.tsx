import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { UsePeerTalk } from "../hooks/usePeerTalk";
import {
  DEFAULT_LAYOUT,
  isLayoutMode,
  type LayoutMode,
} from "../lib/layout";
import { ChatPanel, type PanelTab } from "./ChatPanel";
import { ControlBar } from "./ControlBar";
import {
  CheckIcon,
  CopyIcon,
  LeaveIcon,
  UsersIcon,
} from "./Icons";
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
  isLocal: boolean;
  connectionState?: RTCPeerConnectionState;
}

export function Room({ session }: { session: UsePeerTalk }) {
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 980);
  const [panelTab, setPanelTab] = useState<PanelTab>("chat");
  const [unread, setUnread] = useState(0);
  const [copied, setCopied] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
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

  const pinned =
    participants.find((participant) => participant.id === pinnedId) ?? null;
  const sharer = participants.find((participant) => participant.sharing) ?? null;

  // 自動は「固定 / 画面共有があればスポットライト、なければタイル」。
  const effectiveLayout: Exclude<LayoutMode, "auto"> =
    layout === "auto" ? (pinned || sharer ? "spotlight" : "tile") : layout;

  const featured =
    pinned ?? sharer ?? remoteParticipants[0] ?? participants[0] ?? null;
  const others = featured
    ? participants.filter((participant) => participant.id !== featured.id)
    : participants;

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
    if (!pinnedId || pinnedId === "local") return;
    if (!session.peers[pinnedId]) {
      setPinnedId(null);
    }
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
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
      }
    };
  }, []);

  const copyInvite = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
      }
      copyTimer.current = window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // クリップボード API が使えない環境では URL を選択状態にする。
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
      const next = pinnedId === id ? null : id;
      setPinnedId(next);
      // タイル表示から固定したときは、Google Meet と同じく
      // スポットライトへ切り替えて対象を大きく見せる。
      if (next && layout === "tile") {
        setLayout("spotlight");
      }
    },
    [pinnedId, layout],
  );

  const enableAudio = useCallback(() => {
    document.querySelectorAll("video").forEach((video) => {
      void video.play().catch(() => undefined);
    });
    setAudioBlocked(false);
  }, []);

  const handlePlayBlocked = useCallback(() => {
    setAudioBlocked(true);
  }, []);

  const tileCount =
    remoteParticipants.length + 1 + (remoteParticipants.length === 0 ? 1 : 0);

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
    <div className="room">
      <header className="room-header">
        <div className="room-identity">
          <div className="brand brand-small">
            <span className="brand-mark">P</span>
            <span className="brand-name">PeerTalk</span>
          </div>
          <span className="header-divider" aria-hidden="true" />
          <div className="room-title">
            <span className="room-title-label">会議室</span>
            <span className="room-title-id">{session.roomId}</span>
          </div>
          <button
            type="button"
            className={`copy-invite${copied ? " is-copied" : ""}`}
            onClick={() => void copyInvite()}
            title="招待リンクをコピー"
          >
            {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
            <span>{copied ? "コピーしました" : "招待リンク"}</span>
          </button>
        </div>

        <div className="room-actions">
          <button
            type="button"
            className="participant-count participant-count-button"
            onClick={() => openPanel("people")}
            title="参加者を表示"
            aria-label="参加者を表示"
          >
            <UsersIcon size={17} />
            {remoteParticipants.length + 1}
          </button>
          <span className="topology-chip" title="メディアはブラウザ間で直接送受信されます">
            P2P
          </span>
          <button
            type="button"
            className="leave-button"
            onClick={session.leave}
          >
            <LeaveIcon size={17} />
            <span>退出</span>
          </button>
        </div>
      </header>

      {audioBlocked && (
        <button type="button" className="audio-unlock" onClick={enableAudio}>
          🔊 クリックして音声を有効にしてください
        </button>
      )}

      <div className={`room-body${panelOpen ? " panel-open" : ""}`}>
        <main className={`stage stage-${effectiveLayout}`}>
          {effectiveLayout === "tile" ? (
            <div className="video-grid" data-count={Math.min(tileCount, 6)}>
              {participants.map((participant) => renderTile(participant))}

              {remoteParticipants.length === 0 && (
                <div className="waiting-card">
                  <div className="waiting-icon">
                    <UsersIcon size={30} />
                  </div>
                  <h2>参加者を待っています</h2>
                  <p>
                    招待リンクを共有すると、同じ会議室に参加できます。
                    <br />
                    メディアはブラウザ間で直接接続されます。
                  </p>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => void copyInvite()}
                  >
                    {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
                    {copied ? "コピーしました" : "招待リンクをコピー"}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className={`focus-layout focus-${effectiveLayout}`}>
              {featured && (
                <div className="focus-main">
                  {renderTile(featured, { featured: true })}
                </div>
              )}
              {others.length > 0 && (
                <div
                  className={`filmstrip filmstrip-${effectiveLayout}`}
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
          <ChatPanel
            tab={panelTab}
            onTabChange={changePanelTab}
            messages={session.messages}
            selfId={session.selfId}
            selfName={session.selfName}
            selfMicOn={session.micOn}
            selfCamOn={session.camOn}
            selfSharing={session.sharing}
            peers={remotePeers}
            chatMaxLength={session.config.chatMaxLength}
            pinnedId={pinnedId}
            onTogglePin={togglePin}
            onSend={session.sendChat}
            onClose={() => setPanelOpen(false)}
          />
        )}
      </div>

      <ControlBar
        micOn={session.micOn}
        camOn={session.camOn}
        sharing={session.sharing}
        chatOpen={panelOpen && panelTab === "chat"}
        unread={unread}
        layout={layout}
        onToggleMic={session.toggleMic}
        onToggleCam={session.toggleCam}
        onToggleShare={() => void session.toggleShare()}
        onToggleChat={toggleChat}
        onLayoutChange={setLayout}
        onLeave={session.leave}
      />
    </div>
  );
}
