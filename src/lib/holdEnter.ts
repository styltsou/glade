const held = new WeakSet<HTMLElement>();

/**
 * For the `ref` of what a dialog puts on screen. That takes a while to draw, the app behind it more
 * so, and a CSS enter animation would be over by then. It is held at its first frame until that has
 * been painted, as useCardFade does for a board card.
 */
export function holdEnter(node: HTMLElement | null): void {
  if (!node || held.has(node)) return;
  held.add(node);
  node.style.animationPlayState = "paused";
  requestAnimationFrame(() => requestAnimationFrame(() => (node.style.animationPlayState = "")));
}
