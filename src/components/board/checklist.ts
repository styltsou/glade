/** Writing checklists in a card's Markdown. */

/** Items that were started and left empty at the end of a card. */
export function dropEmptyItems(text: string): string {
  return text.replace(/(?:(?:^|\n)[ \t]*[-*+] \[ \][ \t]*)+\s*$/, "");
}
