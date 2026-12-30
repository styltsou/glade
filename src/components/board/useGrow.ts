import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import { EASE, SHIFT } from "./motion";

/**
 * Eases the height of a box, and with it whatever is around it, as another thing takes
 * the place of what is in it: a field that of its text, or a checklist that of its button.
 *
 * With `watch`, also when what it shows gets taller or shorter by itself, such as
 * a picture that loads, is removed or is put back. What is typed is never eased.
 */
export function useGrow(box: RefObject<HTMLElement | null>, open: boolean, { watch = false, opening = SHIFT, closing = SHIFT }: { watch?: boolean; opening?: number; closing?: number } = {}) {
  const reduceMotion = useReducedMotion();
  const was = useRef(open);
  const from = useRef<number | null>(null);
  const pressed = useRef(false);
  const release = useRef(() => {});
  const running = useRef<Animation | null>(null);
  const seen = useRef<{ height: number; width: number } | null>(null);

  // The page still shows what is about to go.
  if (was.current !== open) from.current = box.current?.offsetHeight ?? null;

  const ease = (element: HTMLElement, before: number, duration = SHIFT) => {
    running.current?.cancel();
    const after = element.offsetHeight;
    if (before === after || reduceMotion || typeof element.animate !== "function") return;
    const animation = element.animate([{ height: `${before}px`, minHeight: `${before}px` }, { height: `${after}px`, minHeight: `${after}px` }], { duration, easing: EASE });
    running.current = animation;
    // Nothing shows outside it, or gives the card a scrollbar, before there is room for it.
    element.style.overflow = "clip";
    animation.onfinish = animation.oncancel = () => {
      if (running.current !== animation) return;
      running.current = null;
      element.style.overflow = "";
    };
  };

  useEffect(() => {
    const press = () => { pressed.current = true; };
    const lift = () => { pressed.current = false; };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", lift, true);
    window.addEventListener("pointercancel", lift, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", lift, true);
      window.removeEventListener("pointercancel", lift, true);
      release.current();
    };
  }, []);

  useLayoutEffect(() => {
    was.current = open;
    seen.current = null;
    release.current();
    const element = box.current;
    const before = from.current;
    from.current = null;
    if (!element || before === null) return;
    if (open || !pressed.current) return ease(element, before, open ? opening : closing);

    // A press beside the field ended it. What was pressed stays under the pointer until it is let go, or the click would miss it.
    element.style.minHeight = `${before}px`;
    let timer = 0;
    const lifted = () => { timer = window.setTimeout(() => { release.current(); ease(element, before, closing); }); };
    window.addEventListener("pointerup", lifted, { once: true });
    window.addEventListener("pointercancel", lifted, { once: true });
    release.current = () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", lifted);
      window.removeEventListener("pointercancel", lifted);
      element.style.minHeight = "";
      release.current = () => {};
    };
  }, [open]);

  // Its text can be another element after any render.
  const shown = useRef<Element | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    // Tests have no ResizeObserver.
    if (!watch || typeof ResizeObserver === "undefined") return;
    const content = open ? null : box.current?.firstElementChild ?? null;
    if (content === shown.current) return;
    shown.current = content;
    observer.current?.disconnect();
    if (!content) return;
    observer.current = new ResizeObserver(([entry]) => {
      const element = box.current;
      const { height, width } = entry.contentRect;
      const last = seen.current;
      seen.current = { height, width };
      // Lines that break elsewhere in a wider or narrower pane follow it at once.
      if (!element || !last || last.width !== width || Math.abs(last.height - height) < 1) return;
      ease(element, running.current ? element.offsetHeight : element.offsetHeight - (height - last.height));
    });
    observer.current.observe(content);
  });
  useEffect(() => () => {
    observer.current?.disconnect();
    // A development-only second mount starts over.
    shown.current = null;
  }, []);
}
