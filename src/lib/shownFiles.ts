import { useMemo } from "react";
import { isPdfPath } from "@/lib/paths";
import { useStore } from "@/store";
import type { VaultEntry } from "@/types";

/**
 * The "Show PDFs" setting only decides what gets listed. PDFs stay in the store's entries,
 * recents and pins, so links to them open and turning it back on brings everything back.
 */
export const isListed = (path: string, showPdfs: boolean): boolean => showPdfs || !isPdfPath(path);

/** The tree without its PDFs. Every folder stays, also one that held nothing else. */
export function withoutPdfs(entries: VaultEntry[]): VaultEntry[] {
  return entries
    .filter((entry) => entry.is_dir || !isPdfPath(entry.path))
    .map((entry) => (entry.is_dir ? { ...entry, children: withoutPdfs(entry.children ?? []) } : entry));
}

/** The tree without the folder at `path`. */
export function withoutFolder(entries: VaultEntry[], path: string): VaultEntry[] {
  return entries
    .filter((entry) => !entry.is_dir || entry.path !== path)
    .map((entry) => (entry.is_dir && path.startsWith(`${entry.path}/`) ? { ...entry, children: withoutFolder(entry.children ?? [], path) } : entry));
}

/** The open folder's files as they should be listed. */
export function useShownEntries(): VaultEntry[] {
  const entries = useStore((s) => s.entries);
  const showPdfs = useStore((s) => s.showPdfs);
  return useMemo(() => (showPdfs ? entries : withoutPdfs(entries ?? [])), [entries, showPdfs]);
}
