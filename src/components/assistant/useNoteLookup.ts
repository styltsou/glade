import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "@/store";
import { mentionTargets } from "@/lib/assistantMentions";

export interface NoteLookup {
  /** False once the note or folder is gone from the open folder (deleted, or moved out). */
  exists: boolean;
  /** Its title now, when Glade knows it. */
  title?: string;
}

// What disk said about paths the sidebar tree does not list, per file-change version.
let answered: { version: number; root: string | undefined; exists: Map<string, boolean> } = { version: -1, root: undefined, exists: new Map() };
const asking = new Set<string>();

/**
 * Chat references point at paths; this says what is there now. References show a note's
 * current title, and one whose note is gone stays visible but can no longer be opened.
 *
 * The sidebar tree leaves out hidden and git-ignored folders, so a path it does not list is
 * checked on disk before it is called gone. Until disk answers, it counts as present.
 */
export function useNoteLookup(): (path: string) => NoteLookup {
  const entries = useStore((s) => s.entries);
  const loaded = useStore((s) => s.isVaultLoaded);
  const loose = useStore((s) => s.target?.kind === "file");
  const root = useStore((s) => s.target?.path);
  const version = useStore((s) => s.filesVersion);
  const noteCache = useStore((s) => s.noteCache);
  const [, rerender] = useState(0);
  const index = useMemo(() => new Map(mentionTargets(entries).map((t) => [t.path, t])), [entries]);
  const unlisted = useMemo(() => new Set<string>(), [index, version, root]);

  if (answered.version !== version || answered.root !== root) answered = { version, root, exists: new Map() };

  // Ask disk, in one batch, about the paths seen this render that the tree does not list.
  useEffect(() => {
    const paths = [...unlisted].filter((path) => !answered.exists.has(path) && !asking.has(path));
    if (!paths.length) return;
    paths.forEach((path) => asking.add(path));
    const asked = answered;
    void invoke<boolean[]>("paths_exist", { paths })
      .then((found) => {
        if (asked !== answered) return;
        paths.forEach((path, i) => asked.exists.set(path, found[i] ?? true));
        rerender((n) => n + 1);
      })
      .catch(() => {})
      .finally(() => paths.forEach((path) => asking.delete(path)));
  });

  return useCallback((path: string) => {
    const known = index.get(path);
    const title = noteCache[path]?.title || known?.name;
    // Before the folder is read, and in a window showing a single file, nothing is called missing.
    if (!loaded || loose || known) return { exists: true, title };
    unlisted.add(path);
    return { exists: answered.exists.get(path) ?? true, title };
  }, [index, noteCache, loaded, loose, unlisted]);
}
