import type { VaultEntry } from "@/types";

export interface MentionTarget {
  path: string;
  name: string;
  /** Folder the target lives in, "" at the vault root. */
  parent: string;
  isDir: boolean;
  modified: string | null;
}

/** A folder attachment sends its notes; past this many, ask for a narrower mention instead. */
export const MAX_FOLDER_NOTES = 25;

export function mentionTargets(entries: VaultEntry[], out: MentionTarget[] = []): MentionTarget[] {
  for (const entry of entries) {
    const slash = entry.path.lastIndexOf("/");
    out.push({ path: entry.path, name: entry.name, parent: slash < 0 ? "" : entry.path.slice(0, slash), isDir: entry.is_dir, modified: entry.modified });
    if (entry.is_dir && entry.children?.length) mentionTargets(entry.children, out);
  }
  return out;
}

export function isInside(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`);
}

export function notesInFolder(targets: MentionTarget[], folder: string): MentionTarget[] {
  return targets.filter((t) => !t.isDir && isInside(t.path, folder));
}

/**
 * Name matches beat path matches, and a name that starts with the query beats one that only
 * contains it. With no query yet, the most recently edited come first.
 */
export function rankMentions(targets: MentionTarget[], query: string, excluded: (target: MentionTarget) => boolean, limit = 8): MentionTarget[] {
  const q = query.toLowerCase();
  const scored: { score: number; target: MentionTarget }[] = [];
  for (const target of targets) {
    if (excluded(target)) continue;
    const name = target.name.toLowerCase();
    const score = !q ? 0 : name.startsWith(q) ? 0 : name.includes(q) ? 1 : target.path.toLowerCase().includes(q) ? 2 : -1;
    if (score >= 0) scored.push({ score, target });
  }
  scored.sort((a, b) => a.score - b.score || (q
    ? a.target.name.length - b.target.name.length || a.target.name.localeCompare(b.target.name)
    : (b.target.modified ?? "").localeCompare(a.target.modified ?? "")));
  return scored.slice(0, limit).map((s) => s.target);
}
