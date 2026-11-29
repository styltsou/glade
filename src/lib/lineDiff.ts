/** A line in a diff: kept, removed or added. */
export interface DiffLine { kind: "same" | "removed" | "added"; text: string }

/** Beyond this many lines on either side, a diff shows only its counts. */
export const MAX_DIFF_LINES = 400;

const lines = (text: string) => (text ? text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n") : []);

/**
 * The lines that differ between two texts, by longest common subsequence, with up to `context`
 * unchanged lines around each change. Null when either side is too long to compare here.
 */
export function lineDiff(before: string, after: string, context = 2): DiffLine[] | null {
  const a = lines(before), b = lines(after);
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return null;
  // Lengths of the longest common subsequence of a[i..] and b[j..].
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const all: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { all.push({ kind: "same", text: a[i] }); i++; j++; }
    // On a tie, removed lines come before the lines that replace them.
    else if (i < a.length && (j === b.length || table[i + 1][j] >= table[i][j + 1])) all.push({ kind: "removed", text: a[i++] });
    else all.push({ kind: "added", text: b[j++] });
  }
  // Keep changes and the lines near them.
  const near = all.map((line, index) => line.kind !== "same" || all.slice(Math.max(0, index - context), index + context + 1).some((l) => l.kind !== "same"));
  return all.filter((_, index) => near[index]);
}

/** How many lines a diff adds and removes. */
export function diffCounts(diff: DiffLine[]): { added: number; removed: number } {
  return { added: diff.filter((l) => l.kind === "added").length, removed: diff.filter((l) => l.kind === "removed").length };
}
