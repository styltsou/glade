import type { NoteSearchResult } from "@/types";

/** File names use `_` and `-` for spaces, so they count as spaces. */
const normalize = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, " ").trim();

export const searchTerms = (query: string) => normalize(query).split(" ").filter(Boolean);

/**
 * How well a file's name, folder and tags match, or null when they don't cover every
 * word. Title beats path, path beats tags. Always above `TEXT_SCORE`, so matches in the
 * text, which arrive a moment later, never move the rows already shown.
 */
function nameScore(file: NoteSearchResult, query: string, terms: string[]): number | null {
  const title = normalize(file.title);
  if (title === query || title.replace(/\.pdf$/, "") === query) return 100;
  if (title.startsWith(query)) return 90;
  if (` ${title}`.includes(` ${query}`)) return 80;
  if (title.includes(query)) return 70;
  if (terms.every((t) => title.includes(t))) return 60;

  const path = normalize(file.path);
  if (path.includes(query)) return 50;
  if (terms.every((t) => path.includes(t))) return 45;

  const tags = (file.tags ?? []).map(normalize);
  if (tags.includes(query)) return 40;
  if (tags.some((tag) => tag.includes(query))) return 35;
  return terms.every((t) => title.includes(t) || path.includes(t) || tags.some((tag) => tag.includes(t))) ? 30 : null;
}

/** The words together in the text, or only apart. */
const TEXT_SCORE = { phrase: 20, words: 10 };

/**
 * One list, best first: files matched by name, folder or tag, then `textMatches` (found
 * by the full-text search). Equal matches go by how recently they were opened, then changed.
 */
export function rankFiles<F extends NoteSearchResult>(files: F[], textMatches: F[], query: string, recentPaths: string[] = []): F[] {
  const q = normalize(query);
  const terms = searchTerms(query);
  const recency = new Map(recentPaths.map((path, i) => [path, i]));

  const scored = new Map<string, { file: F; score: number }>();
  for (const file of files) {
    const score = q ? nameScore(file, q, terms) : 0;
    if (score !== null) scored.set(file.path, { file, score });
  }
  for (const file of textMatches) {
    if (scored.has(file.path)) continue;
    const together = normalize(file.preview ?? "").includes(q);
    scored.set(file.path, { file, score: together ? TEXT_SCORE.phrase : TEXT_SCORE.words });
  }

  const opened = (file: F) => recency.get(file.path) ?? Infinity;
  const changed = (file: F) => Date.parse(file.modified ?? "") || 0;
  return [...scored.values()]
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      const [openedA, openedB] = [opened(a.file), opened(b.file)];
      if (openedA !== openedB) return openedA < openedB ? -1 : 1;
      return changed(b.file) - changed(a.file) || a.file.path.localeCompare(b.file.path);
    })
    .map((entry) => entry.file);
}
