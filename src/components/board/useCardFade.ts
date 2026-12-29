import { useLayoutEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import { EASE } from "./motion";

const OPEN = 120;
const CLOSE = 80;

/**
 * Fades an opened card in, barely growing, and out again faster. Either way can be
 * turned around halfway, and carries on from where it is.
 */
export function useCardFade({ open, layer, panel, scrim, onFaded }: {
  open: boolean;
  /** What holds the panel, once it is there. */
  layer: HTMLElement | null;
  panel: RefObject<HTMLElement | null>;
  scrim: RefObject<HTMLElement | null>;
  /** The panel is no longer seen, and can go. */
  onFaded: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const running = useRef<Animation[]>([]);
  const waiting = useRef(0);

  const stop = () => {
    cancelAnimationFrame(waiting.current);
    running.current.forEach((animation) => animation.cancel());
    running.current = [];
  };

  useLayoutEffect(() => {
    const box = panel.current;
    if (!layer || !box || !scrim.current) return;
    if (typeof box.animate !== "function") {
      if (!open) onFaded();
      return;
    }
    const interrupted = running.current.length > 0;
    const { opacity, scale } = getComputedStyle(box);
    const hidden = { opacity: "0", scale: reduceMotion ? "1" : "0.98" };
    const shown = { opacity: "1", scale: "1" };
    const from = interrupted ? { opacity, scale: scale === "none" ? "1" : scale } : open ? hidden : shown;
    stop();

    const timing = { duration: open ? OPEN : CLOSE, easing: EASE, fill: "both" as const };
    const fade = box.animate([from, open ? shown : hidden], timing);
    running.current = [fade, scrim.current.animate([{ opacity: from.opacity }, { opacity: open ? "1" : "0" }], timing)];
    fade.onfinish = () => {
      if (open) stop();
      else onFaded();
    };
    // A new panel takes a while to draw. Were the clock running, it would be over by then.
    if (!open || interrupted) return;
    const started = running.current;
    started.forEach((animation) => animation.pause());
    waiting.current = requestAnimationFrame(() => {
      waiting.current = requestAnimationFrame(() => started.forEach((animation) => animation.play()));
    });
  }, [open, layer]);

  useLayoutEffect(() => stop, []);
}
