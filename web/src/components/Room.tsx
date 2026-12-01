import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { UsePeerTalk } from "../hooks/usePeerTalk";
import { ChatPanel } from "./ChatPanel";
import { ControlBar } from "./ControlBar";
import {
  CheckIcon,
  CopyIcon,
  LeaveIcon,
  UsersIcon,
} from "./Icons";
import { VideoTile } from "./VideoTile";

export function Room({ session }: { session: UsePeerTalk }) {
  const [chatOpen, setChatOpen] = useState(() => window.innerWidth >= 980);
  const [unread, setUnread] = useState(0);
  const [copied, setCopied] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const previousMessageCount = useRef(session.messages.length);
  const copyTimer = useRef<number | null>(null);

  const remotePeers = useMemo(
    () =>
      Object.values(session.peers).sort((a, b) =>
        a.info.name.localeCompare(b.info.name, "ja"),
      ),
    [session.peers],
  );

  const inviteUrl = useMemo(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", session.roomId);
    return url.toString();
  }, [session.roomId]);

  useEffect(() => {
    const current = session.messages.length;
    const previous = previousMessageCount.current;
    previousMessageCount.current = current;
    if (current > previous && !chatOpen) {
      setUnread((value) => value + (current - previous));
    }
  }, [session.messages.length, chatOpen]);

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

  const toggleChat = useCallback(() => {
    setChatOpen((open) => {
      if (!open) setUnread(0);
      return !open;
    });
  }, []);

  const enableAudio = useCallback(() => {
    document.querySelectorAll("video").forEach((video) => {
      void video.play().catch(() => undefined);
    });
    setAudioBlocked(false);
  }, []);

  const handlePlayBlocked = useCallback(() => {
    setAudioBlocked(true);
  }, []);

  const tileCount = remotePeers.length + 1 + (remotePeers.length === 0 ? 1 : 0);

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
          <span className="participant-count" title="参加者数">
            <UsersIcon size={17} />
            {remotePeers.length + 1}
          </span>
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

      <div className={`room-body${chatOpen ? " chat-open" : ""}`}>
        <main className="stage">
          <div className="video-grid" data-count={Math.min(tileCount, 6)}>
            <VideoTile
              stream={session.previewStream}
              name={session.selfName || "あなた"}
              micOn={session.micOn}
              videoOn={session.camOn || session.sharing}
              sharing={session.sharing}
              isLocal
              connectionState="connected"
            />

            {remotePeers.map((peer) => (
              <VideoTile
                key={peer.info.id}
                stream={peer.stream}
                epoch={peer.epoch}
                name={peer.info.name}
                micOn={peer.info.mic}
                videoOn={peer.info.cam || peer.info.sharing}
                sharing={peer.info.sharing}
                connectionState={peer.connectionState}
                onPlayBlocked={handlePlayBlocked}
              />
            ))}

            {remotePeers.length === 0 && (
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
        </main>

        {chatOpen && (
          <ChatPanel
            messages={session.messages}
            selfId={session.selfId}
            selfName={session.selfName}
            peers={remotePeers}
            chatMaxLength={session.config.chatMaxLength}
            onSend={session.sendChat}
            onClose={() => setChatOpen(false)}
          />
        )}
      </div>

      <ControlBar
        micOn={session.micOn}
        camOn={session.camOn}
        sharing={session.sharing}
        chatOpen={chatOpen}
        unread={unread}
        onToggleMic={session.toggleMic}
        onToggleCam={session.toggleCam}
        onToggleShare={() => void session.toggleShare()}
        onToggleChat={toggleChat}
        onLeave={session.leave}
      />
    </div>
  );
}
