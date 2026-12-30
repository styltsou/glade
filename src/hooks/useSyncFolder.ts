import { useEffect, useRef, useState } from "react";
import { useStore } from "@/store";
import type { SyncFolder } from "@/types";

/** Long enough to be read as syncing. */
const MIN_SYNCING_MS = 600;

/**
 * How the open folder's sync stands, to show. Most passes take a blink, so syncing keeps showing
 * for a moment rather than flashing by.
 */
export function useSyncFolder(): SyncFolder | null {
  const folder = useStore((s) => (s.target?.kind === "folder" ? s.sync?.folder ?? null : null));
  const syncing = folder?.state === "syncing";
  const none = folder === null;
  const [held, setHeld] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (syncing) {
      since.current = Date.now();
      setHeld(true);
      return;
    }
    // Another folder's sync has nothing to do with this one's.
    if (none) return setHeld(false);
    const timer = setTimeout(() => setHeld(false), Math.max(0, since.current + MIN_SYNCING_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [syncing, none]);
  return folder && held && !syncing ? { ...folder, state: "syncing", progress: null } : folder;
}
