import { useEffect } from "react";
import { syncsElsewhere } from "@/lib/syncStatus";
import { useStore } from "@/store";

const RETRY_MS = 2 * 60_000;

/** Glade uses one service at a time: a folder set up with another moves to it when it is open, unless it is paused. */
export function useSyncMove() {
  const move = useStore((s) => {
    const folder = s.target?.kind === "folder" ? s.sync?.folder : null;
    const next = folder && folder.state !== "paused" && syncsElsewhere(folder, s.sync!.providers);
    return next ? `${s.target!.path} ${next.id} ${next.account!.id}` : null;
  });
  useEffect(() => {
    if (!move) return;
    const { moveSync } = useStore.getState();
    void moveSync();
    // As syncing itself does after an error. A question waits for its answer.
    const retry = () => { if (useStore.getState().syncMove?.error) void moveSync(); };
    const timer = setInterval(retry, RETRY_MS);
    window.addEventListener("focus", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", retry);
    };
  }, [move]);
}
