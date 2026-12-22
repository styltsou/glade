import { useCallback, useEffect, useRef, useState } from "react";
import { withinSafeArea } from "@/lib/safeArea";

const ZONE = "[data-sidebar-preview-zone]";
const PANEL = "[data-sidebar-preview-panel]";
const inZone = (target: EventTarget | null) =>
  target instanceof Element && target.closest(ZONE) !== null;

/** A hover preview never changes the persisted, pinned sidebar state. */
export function useSidebarPreview(enabled: boolean) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // While the pointer crosses the gap around the zones, this keeps the preview
  // open as long as the pointer stays in the safe triangle toward it.
  const chase = useRef<((event: PointerEvent) => void) | null>(null);

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const stopChase = useCallback(() => {
    if (chase.current) window.removeEventListener("pointermove", chase.current);
    chase.current = null;
  }, []);

  const close = useCallback(() => {
    stopChase();
    clear();
    setOpen(false);
  }, [clear, stopChase]);

  const enter = useCallback((event: React.PointerEvent) => {
    stopChase();
    if (!enabled || event.pointerType !== "mouse") return;
    clear();
    if (!open) timer.current = setTimeout(() => setOpen(true), 350);
  }, [clear, enabled, open, stopChase]);

  const leave = useCallback((event: React.PointerEvent) => {
    // Moving between the zones (the toggle, the bridges, the peek) never closes it.
    if (inZone(event.relatedTarget)) return;
    if (!open || event.pointerType !== "mouse" || !event.relatedTarget) return close();
    const panel = document.querySelector(PANEL);
    if (!panel) return close();
    const origin = { x: event.clientX, y: event.clientY };
    const target = panel.getBoundingClientRect();
    const move = (e: PointerEvent) => {
      if (inZone(e.target)) stopChase();
      else if (!withinSafeArea(origin, target, { x: e.clientX, y: e.clientY })) close();
    };
    stopChase();
    chase.current = move;
    window.addEventListener("pointermove", move);
  }, [close, open, stopChase]);

  const dismiss = close;

  useEffect(() => { if (!enabled) dismiss(); }, [enabled, dismiss]);
  useEffect(() => () => { clear(); stopChase(); }, [clear, stopChase]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") dismiss(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, dismiss]);
  return { open: enabled && open, enter, leave, dismiss };
}
export type SidebarPreview = ReturnType<typeof useSidebarPreview>;
