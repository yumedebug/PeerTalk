import { useEffect, useMemo } from "react";

import { Lobby } from "./components/Lobby";
import { CloseIcon } from "./components/Icons";
import { Room } from "./components/Room";
import { usePeerTalk } from "./hooks/usePeerTalk";

export default function App() {
  const session = usePeerTalk();
  const initialRoom = useMemo(
    () => new URLSearchParams(window.location.search).get("room") ?? "",
    [],
  );

  const inRoom = session.phase === "in-room";

  return (
    <div className={`app${inRoom ? " app-room" : ""}`}>
      {inRoom ? (
        <Room session={session} />
      ) : (
        <Lobby
          joining={session.phase === "joining"}
          config={session.config}
          initialRoom={initialRoom}
          onJoin={(options) => {
            void session.join(options);
          }}
        />
      )}
      {session.error && (
        <Toast message={session.error} onClose={session.clearError} />
      )}
    </div>
  );
}

function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 9000);
    return () => window.clearTimeout(timer);
  }, [message, onClose]);

  return (
    <div className="toast" role="alert">
      <span>{message}</span>
      <button type="button" onClick={onClose} aria-label="閉じる">
        <CloseIcon size={16} />
      </button>
    </div>
  );
}
