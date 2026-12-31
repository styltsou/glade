import { useEffect, useMemo, useRef, useState } from "react";
import { onItsWay } from "@/lib/syncStatus";
import { useStore } from "@/store";
import type { SyncFolder } from "@/types";

/** Long enough to be read as syncing. */
const MIN_SYNCING_MS = 600;
/** What is over sooner isn't worth showing on a folder that was synced. */
const UNSEEN_MS = 400;

/**
 * How the open folder's sync stands, to show. Most passes take a blink: those don't show at all, and what
 * takes a little longer keeps showing as syncing for a moment, so nothing flashes by.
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
  // How far the pass got, to stay in sight with it.
  const reached = useRef<SyncFolder["progress"]>(null);
  // As it was before this pass, if that was synced with the same service.
  const calm = useRef<{ root: string; folder: SyncFolder } | null>(null);
  const before = syncing && !held && calm.current?.root === root && calm.current.folder.provider === folder.provider ? calm.current.folder : null;
  const unseen = before !== null;
  useEffect(() => {
    if (syncing) reached.current = folder.progress;
    else calm.current = root && folder?.state === "synced" ? { root, folder } : null;
  }, [root, folder, syncing]);
  useEffect(() => {
    if (syncing) {
      const show = () => {
        since.current = Date.now();
        setHeld(true);
      };
      if (!unseen) return show();
      const timer = setTimeout(show, UNSEEN_MS);
      return () => clearTimeout(timer);
    }
    if (over) return setHeld(false);
    const timer = setTimeout(() => setHeld(false), Math.max(0, since.current + MIN_SYNCING_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [syncing, over, unseen]);
  if (before) return before;
  if (!folder || !held || syncing || over) return folder;
  const at = reached.current;
  return { ...folder, state: "syncing", progress: at && folder.state === "synced" ? { ...at, done: at.total, bytes: at.total_bytes } : at };
}
