import { useEffect, useMemo, useState } from "react";

import { Lobby } from "./components/Lobby";
import { CloseIcon } from "./components/Icons";
import { LegalPage } from "./components/LegalPage";
import { Room } from "./components/Room";
import { usePeerTalk } from "./hooks/usePeerTalk";
import { currentRoute, navigate, type Route } from "./lib/routing";

export default function App() {
  const session = usePeerTalk();
  const [route, setRoute] = useState<Route>(() => currentRoute());
  const initialRoom = useMemo(
    () => new URLSearchParams(window.location.search).get("room") ?? "",
    [],
  );

  useEffect(() => {
    const onPopState = () => setRoute(currentRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const inRoom = session.phase === "in-room";

  if (route !== "home") {
    return (
      <div className="app app-legal">
        <LegalPage route={route} onNavigate={navigate} />
      </div>
    );
  }

  return (
    <div className={`app${inRoom ? " app-room" : ""}`}>
      {inRoom ? (
        <Room session={session} />
      ) : (
        <Lobby
          joining={session.phase === "joining"}
          config={session.config}
          initialRoom={initialRoom}
          previewStream={session.previewStream}
          onPreparePreview={() => void session.preparePreview()}
          onJoin={(options) => {
            void session.join(options);
          }}
          onNavigate={navigate}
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
