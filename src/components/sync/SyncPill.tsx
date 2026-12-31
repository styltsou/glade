import { useLayoutEffect, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { RefreshCw } from "lucide-react";
import { EASE, EASE_OUT } from "@/components/board/motion";
import { syncStateLabel, syncStateTone } from "@/lib/syncStatus";
import type { SyncState } from "@/types";

const SECONDS = 0.18;

/**
 * How the sync stands, in words, with a turning sign while it is going on. From one state to the next the words
 * fade over, the color with them (assistant.css), and the pill grows or shrinks to fit.
 */
export function SyncPill({ state }: { state: SyncState }) {
  const reduce = useReducedMotion();
  const pill = useRef<HTMLSpanElement>(null);
  const width = useRef<number>(undefined);
  const resizing = useRef<Animation>(undefined);

  useLayoutEffect(() => {
    const el = pill.current!;
    // From wherever it is, also in the middle of the last change. At rest it has no width of its own.
    const from = resizing.current?.playState === "running" ? parseFloat(getComputedStyle(el).width) : width.current;
    resizing.current?.cancel();
    const to = (width.current = el.offsetWidth);
    if (reduce || !from || from === to) return;
    resizing.current = el.animate?.([{ width: `${from}px` }, { width: `${to}px` }], { duration: SECONDS * 1000, easing: EASE });
  }, [state, reduce]);

  return (
    <span ref={pill} role="status" aria-live="polite" className="assistant-agent-state relative overflow-hidden" data-tone={syncStateTone(state)}>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={state}
          className="inline-flex items-center gap-1 align-top"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: SECONDS, ease: EASE_OUT }}
        >
          {state === "syncing" && <RefreshCw aria-hidden className="size-2.5 shrink-0 stroke-[2.75] motion-safe:animate-spin" />}
          {syncStateLabel(state)}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
