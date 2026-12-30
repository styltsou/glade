/** Writing checklists in a card's Markdown. */

/** Items that were started and left empty at the end of a card. */
export function dropEmptyItems(text: string): string {
  return text.replace(/(?:(?:^|\n)[ \t]*[-*+] \[ \][ \t]*)+\s*$/, "");
}

export interface NamedItem {
  id: number;
  mark: string;
  text: string;
}

/**
 * Give each item a name it keeps while others come and go around it. Markdown has none,
 * so what is the same at both ends stays, and what is between is found by its text, or
 * by its place when nothing came or went.
 */
export function nameItems(before: NamedItem[], items: { mark: string; text: string }[], next: () => number): NamedItem[] {
  const same = (a: { mark: string; text: string }, b: { mark: string; text: string }) => a.mark === b.mark && a.text === b.text;
  const shortest = Math.min(before.length, items.length);
  let start = 0;
  while (start < shortest && same(before[start], items[start])) start++;
  let end = 0;
  while (end < shortest - start && same(before[before.length - 1 - end], items[items.length - 1 - end])) end++;
  const left = before.slice(start, before.length - end);
  const ids = items.map((_, i) => {
    if (i < start) return before[i].id;
    if (i >= items.length - end) return before[before.length - items.length + i].id;
    if (before.length === items.length) return before[i].id;
    const at = left.findIndex((other) => other.text === items[i].text);
    return at < 0 ? next() : left.splice(at, 1)[0].id;
  });
  return items.map(({ mark, text }, i) => ({ id: ids[i], mark, text }));
}
