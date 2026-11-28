/** Preview widths without store updates or persistence on every pointer move. */
export function startSidebarResize(
  handle: HTMLElement,
  event: { pointerId: number; clientX: number },
  width: number,
  commit: (width: number) => void,
  onEnd: () => void,
  options: { edge?: "left" | "right"; property?: string; kind?: string; minimum?: number; maximum?: number } = {},
) {
  const root = document.documentElement;
  const startX = event.clientX;
  const property = options.property ?? "--sidebar-live-width";
  const previousCursor = document.body.style.cursor;
  let nextWidth = width;
  let frame = 0;
  let ended = false;
  root.dataset.resizing = options.kind ?? "sidebar";
  document.body.style.cursor = "ew-resize";
  handle.setPointerCapture(event.pointerId);

  const preview = () => {
    frame = 0;
    root.style.setProperty(property, `${nextWidth}px`);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    const delta = options.edge === "right" ? startX - e.clientX : e.clientX - startX;
    nextWidth = Math.max(options.minimum ?? 200, Math.min(options.maximum ?? 600, Math.round(width + delta)));
    if (!frame) frame = requestAnimationFrame(preview);
  };
  const finish = (save: boolean) => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", release);
    handle.removeEventListener("pointercancel", cancel);
    handle.removeEventListener("lostpointercapture", cancel);
    window.removeEventListener("blur", cancel);
    if (save) commit(nextWidth);
    root.style.removeProperty(property);
    delete root.dataset.resizing;
    document.body.style.cursor = previousCursor;
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    onEnd();
  };
  const release = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    // Include the final pointer position even if its frame hasn't painted yet.
    move(e);
    finish(true);
  };
  const cancel = () => finish(true);
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", release);
  handle.addEventListener("pointercancel", cancel);
  handle.addEventListener("lostpointercapture", cancel);
  window.addEventListener("blur", cancel);
  return () => finish(false);
}
