/** Writing checklists in a card's Markdown. */

const ITEM = /^([ \t]*)([-*+]) \[[ xX]\](?: |$)/;

/** Items that were started and left empty at the end of a card. */
export function dropEmptyItems(text: string): string {
  return text.replace(/(?:(?:^|\n)[ \t]*[-*+] \[ \][ \t]*)+\s*$/, "");
}

/**
 * What Shift+Enter does on a checklist line: the next item starts, or, from an
 * empty one, the list ends. Null on any other line, where it is a plain line break.
 */
export function nextItem(value: string, caret: number): { value: string; caret: number } | null {
  const start = value.lastIndexOf("\n", caret - 1) + 1;
  const item = ITEM.exec(value.slice(start, caret));
  if (!item) return null;
  if (start + item[0].length === caret && /^(\n|$)/.test(value.slice(caret))) {
    return { value: value.slice(0, start) + value.slice(caret), caret: start };
  }
  const added = `\n${item[1]}${item[2]} [ ] `;
  return { value: value.slice(0, caret) + added + value.slice(caret), caret: caret + added.length };
}
