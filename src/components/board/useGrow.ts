import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import { EASE, SHIFT } from "./motion";

/**
 * Eases the height between a text and the field it is written in, as one takes the
 * place of the other. Call what it returns right before they swap.
 */
export function useGrow(box: RefObject<HTMLElement | null>, writing: boolean) {
  const reduceMotion = useReducedMotion();
  const from = useRef<number | null>(null);
  const pressed = useRef(false);
  const release = useRef(() => {});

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
    release.current();
    const element = box.current;
    const before = from.current;
    from.current = null;
    if (!element || before === null) return;
    const ease = () => {
      const after = element.offsetHeight;
      if (before === after || reduceMotion || typeof element.animate !== "function") return;
      element.animate([{ height: `${before}px`, minHeight: `${before}px` }, { height: `${after}px`, minHeight: `${after}px` }], { duration: SHIFT, easing: EASE });
    };
    if (writing || !pressed.current) return ease();

    // A press beside the field ended it. What was pressed stays under the pointer until it is let go, or the click would miss it.
    element.style.minHeight = `${before}px`;
    let timer = 0;
    const lifted = () => { timer = window.setTimeout(() => { release.current(); ease(); }); };
    window.addEventListener("pointerup", lifted, { once: true });
    window.addEventListener("pointercancel", lifted, { once: true });
    release.current = () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", lifted);
      window.removeEventListener("pointercancel", lifted);
      element.style.minHeight = "";
      release.current = () => {};
    };
  }, [writing]);

  return () => { from.current = box.current?.offsetHeight ?? null; };
}
