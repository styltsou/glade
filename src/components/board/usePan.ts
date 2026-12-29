import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { isMac } from "@/lib/keybindings";

/** Text fields and whatever floats over the board keep the Space bar. */
const TYPING = "input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]";

const MOD = isMac() ? "Meta" : "Control";

/**
 * Drags the board sideways, as Trello does: by its empty space, or from anywhere with Space held.
 * Gives the handlers for the scrolling box, and what the pointer is doing there.
 *
 * Also marks the board with `data-mod` while Ctrl (Cmd on a Mac) is held over it: a click then
 * selects a card and doesn't open it, which the cursor shows. Set on the element, as rendering
 * the board for every shortcut would be a waste.
 */
export function usePan(board: RefObject<HTMLDivElement | null>, busy: boolean) {
  const [ready, setReady] = useState(false);
  const [panning, setPanning] = useState(false);
  const held = useRef(false);
  const over = useRef(false);
  const from = useRef<{ pointer: number; x: number; left: number } | null>(null);
  /** The click that ends a drag is not a click on what is under it. */
  const dragged = useRef(false);
  const busyNow = useRef(busy);
  busyNow.current = busy;
  const mark = (on: boolean) => board.current?.toggleAttribute("data-mod", on && !busyNow.current);

  useEffect(() => {
    // Whether focus was last moved by keys.
    let keyboard = false;
    const hold = (value: boolean) => {
      held.current = value;
      setReady(value);
    };
    const own = (event: KeyboardEvent) => {
      // Not a page scroll, a press of the focused button or a card picked up.
      event.preventDefault();
      event.stopPropagation();
    };
    const down = (event: KeyboardEvent) => {
      if (event.key === "Tab" || event.key.startsWith("Arrow")) keyboard = true;
      if (event.key === MOD && over.current && !(event.target instanceof Element && event.target.closest(TYPING))) mark(true);
      if (event.code !== "Space") return;
      if (!held.current) {
        const target = event.target instanceof Element ? event.target : null;
        if (!over.current || busyNow.current || event.ctrlKey || event.metaKey || event.altKey || target?.closest(TYPING)) return;
        // Reached with the keyboard, a card or column is picked up by Space.
        if (keyboard && target?.matches("[data-drag-id]")) return;
        hold(true);
      }
      own(event);
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === MOD) mark(false);
      if (event.code !== "Space" || !held.current) return;
      own(event);
      hold(false);
    };
    const pointer = () => { keyboard = false; };
    const away = () => {
      hold(false);
      mark(false);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("blur", away);
    };
  }, []);

  const end = () => {
    if (!from.current) return;
    from.current = null;
    setPanning(false);
    // The click, if there is one, comes before this runs.
    setTimeout(() => { dragged.current = false; });
  };

  const handlers = {
    onPointerEnter: () => { over.current = true; },
    onPointerLeave: () => {
      over.current = false;
      mark(false);
    },
    onPointerDownCapture: (event: PointerEvent<HTMLDivElement>) => {
      const box = board.current;
      // A finger scrolls by itself; what is portalled out of the board isn't part of it.
      if (!box || event.button !== 0 || event.pointerType === "touch" || !box.contains(event.target as Node)) return;
      const onScrollbar = box.clientHeight > 0 && event.nativeEvent.offsetY >= box.clientHeight;
      const empty = event.target === box && !onScrollbar;
      if (!held.current && !empty) return;
      // Nothing under the pointer is picked up.
      if (held.current) event.stopPropagation();
      // Pressing the background still leaves the field being written.
      else (document.activeElement as HTMLElement | null)?.blur();
      from.current = { pointer: event.pointerId, x: event.clientX, left: box.scrollLeft };
      // A press on empty space that goes nowhere is a click there.
      dragged.current = held.current;
      box.setPointerCapture?.(event.pointerId);
      setPanning(true);
    },
    // Nor selected or focused. Not on the pointer event, which the pane needs to take focus.
    onMouseDownCapture: (event: MouseEvent) => {
      if (from.current) event.preventDefault();
    },
    onPointerMove: (event: PointerEvent) => {
      over.current = true;
      // The key can have been pressed or let go where the board didn't hear it.
      mark(isMac() ? event.metaKey : event.ctrlKey);
      const start = from.current;
      if (start && event.pointerId === start.pointer && board.current) {
        if (Math.abs(event.clientX - start.x) > 3) dragged.current = true;
        board.current.scrollLeft = start.left - (event.clientX - start.x);
      }
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onClickCapture: (event: MouseEvent) => {
      if (!dragged.current && !held.current) return;
      dragged.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };

  return { handlers, mode: panning ? "panning" : ready ? "ready" : undefined };
}
