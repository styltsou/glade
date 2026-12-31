/** Longer than the holds in globals.css, which start with it. */
const CLOSING_MS = 150;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * A menu closes. The page doesn't take the pointer while it is open, and WebKit only sees what is under
 * the pointer again some frames later. Until then what opened the menu keeps its look (globals.css), rather
 * than fading out and back in under the pointer.
 */
export function markMenuClosing(): void {
  document.documentElement.dataset.menuClosing = "";
  clearTimeout(timer);
  timer = setTimeout(() => delete document.documentElement.dataset.menuClosing, CLOSING_MS);
}
