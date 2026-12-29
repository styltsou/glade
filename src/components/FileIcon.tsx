import { KindIcon } from "@/components/KindIcon";
import { useStore } from "@/store";
import { isBoardNote } from "@/lib/board";
import { isPdfPath } from "@/lib/paths";
import type { VaultEntry } from "@/types";

/** The boards in a folder scan, looked up once per scan: every row asks. */
const scans = new WeakMap<VaultEntry[], Set<string>>();

function scannedBoards(entries: VaultEntry[]): Set<string> {
  let found = scans.get(entries);
  if (!found) {
    const paths: string[] = [];
    const walk = (list: VaultEntry[]) => list.forEach((entry) => {
      if (entry.is_dir) walk(entry.children);
      else if (entry.board) paths.push(entry.path);
    });
    walk(entries);
    scans.set(entries, (found = new Set(paths)));
  }
  return found;
}

/** Whether a file is a board. A loaded copy knows better than the last folder scan. */
export function useIsBoard(path: string | null | undefined): boolean {
  return useStore((s) => {
    if (!path || isPdfPath(path)) return false;
    const loaded = s.noteCache[path];
    return loaded ? isBoardNote(loaded) : scannedBoards(s.entries ?? []).has(path);
  });
}

/**
 * A file's kind, as search shows it. With `plain` off, an ordinary note gets no
 * outline icon, for lists where nearly everything is one. Rich icons always show.
 */
export function FileIcon({ path, className, richClassName, plain = true }: { path: string; className?: string; richClassName?: string; plain?: boolean }) {
  const board = useIsBoard(path);
  const rich = useStore((s) => s.iconStyle === "rich");
  const kind = board ? "board" : isPdfPath(path) ? "pdf" : "note";
  if (kind === "note" && !plain && !rich) return null;
  return <KindIcon kind={kind} label={board ? "Board" : undefined} className={className} richClassName={richClassName} />;
}
