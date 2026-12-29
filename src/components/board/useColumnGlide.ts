import { useLayoutEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import { EASE, GLIDE } from "./motion";

/** The room the board keeps beside a column it scrolls to, as its own padding. */
const EDGE = 32;

interface Before {
  moved: HTMLElement;
  /** Where each column was on screen, and how far its cards were scrolled. */
  columns: Map<HTMLElement, { left: number; scroll: number }>;
}

/**
 * Slides the columns to their new places when one is moved from its menu, and brings that one
 * into view. The board scrolls at once and everything starts from where it was on screen, so
 * the two read as one movement. Call what it returns right before the columns change.
 */
export function useColumnGlide(board: RefObject<HTMLDivElement | null>, body: string) {
  const reduceMotion = useReducedMotion();
  const before = useRef<Before | null>(null);
  const running = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    const start = before.current;
    before.current = null;
    const box = board.current;
    if (!start || !box) return;
    running.current.forEach((animation) => animation.cancel());
    running.current = [];

    // Put elsewhere in the page, an element forgets how far it was scrolled.
    start.columns.forEach(({ scroll }, column) => { if (scroll) cardsOf(column)!.scrollTop = scroll; });
    const place = start.moved.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (place.left < view.left + EDGE) box.scrollLeft -= view.left + EDGE - place.left;
    else if (place.right > view.right - EDGE) box.scrollLeft += place.right - (view.right - EDGE);

    if (reduceMotion || typeof box.animate !== "function") return;
    // Measured before any of them moves.
    const moves = [...start.columns].map(([column, { left }]) => {
      const to = column.getBoundingClientRect();
      return { column, by: left - to.left, seen: Math.min(left, to.left) < view.right && Math.max(left, to.left) + to.width > view.left };
    });
    for (const { column, by, seen } of moves) {
      if (!seen || Math.abs(by) < 1) continue;
      const over = column === start.moved ? { zIndex: 1 } : {};
      running.current.push(column.animate(
        [{ transform: `translateX(${by}px)`, ...over }, { transform: "none", ...over }],
        { duration: GLIDE, easing: EASE },
      ));
    }
    // Held where they start until that has been drawn: on a large board the first frame is slow, and would swallow most of it.
    const started = running.current;
    started.forEach((animation) => animation.pause());
    requestAnimationFrame(() => requestAnimationFrame(() => {
      // Another move can have taken over.
      if (running.current === started) started.forEach((animation) => animation.play());
    }));
  }, [body]);

  return (moved: HTMLElement | null) => {
    before.current = moved && {
      moved,
      columns: new Map(([...board.current!.children] as HTMLElement[]).map((column) => [
        column,
        { left: column.getBoundingClientRect().left, scroll: cardsOf(column)?.scrollTop ?? 0 },
      ])),
    };
  };
}

const cardsOf = (column: HTMLElement) => column.querySelector<HTMLElement>("[data-cards]");
