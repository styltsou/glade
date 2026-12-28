import { isAbsolutePath } from "@/lib/links";

const MAX_RECENT_FILES = 30;

/** `path` moved to the front of the files opened in this folder. The same list when nothing changes. */
export function pushRecent(list: string[], path: string | null): string[] {
  // A file outside the folder keeps its absolute path; Home remembers those.
  if (!path || list[0] === path || isAbsolutePath(path)) return list;
  return [path, ...list.filter((p) => p !== path)].slice(0, MAX_RECENT_FILES);
}

/** Files opened while the saved list was loading stay ahead of it. */
export const mergeRecent = (current: string[], saved: string[]): string[] =>
  [...new Set([...current, ...saved])].slice(0, MAX_RECENT_FILES);
