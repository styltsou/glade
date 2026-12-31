import { useEffect, useMemo, useRef, useState } from "react";
import { onItsWay } from "@/lib/syncStatus";
import { useStore } from "@/store";
import type { SyncFolder } from "@/types";

/** Long enough to be read as syncing. */
const MIN_SYNCING_MS = 600;

/**
 * How the open folder's sync stands, to show. Most passes take a blink, so syncing keeps showing
 * for a moment rather than flashing by.
 */
export function useSyncFolder(): SyncFolder | null {
  const root = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const saved = useStore((s) => s.sync?.folder);
  const providers = useStore((s) => s.sync?.providers);
  const move = useStore((s) => s.syncMove);
  const folder = useMemo(
    () => (root && saved ? onItsWay(saved, providers ?? [], move?.root === root ? move : null) : null),
    [root, saved, providers, move],
  );
  const syncing = folder?.state === "syncing";
  // Another folder's sync has nothing to do with this one's, and a pause was asked for.
  const over = folder === null || folder.state === "paused";
  const [held, setHeld] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (syncing) {
      since.current = Date.now();
      setHeld(true);
      return;
    }
    if (over) return setHeld(false);
    const timer = setTimeout(() => setHeld(false), Math.max(0, since.current + MIN_SYNCING_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [syncing, over]);
  return folder && held && !syncing && !over ? { ...folder, state: "syncing", progress: null } : folder;
}
