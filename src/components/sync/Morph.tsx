import { forwardRef, useLayoutEffect, useRef } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";

/** How long everything takes that changes along with a sync's state, so it moves as one. In seconds. */
const CHANGE = 0.2;
/**
 * Gentler than the app's usual curve: that one covers a third of the way in its first frame, and creeps through its
 * last pixels long after a row looks open, so what is around it is seen to settle in steps.
 */
export const EASE_SOFT = [0.25, 0.46, 0.45, 0.94] as const;

/**
 * Sizes that end between two pixels make what is beside them tremble, as the foot of a menu that opens upwards.
 * For `onUpdate`, called with what is about to be drawn. That also runs a fade in step with the size: left to
 * WebKit, one without the other flashes as it ends.
 */
export const inWholePixels = (drawn: { height?: string | number; width?: string | number }) => {
  for (const side of ["height", "width"] as const) {
    const size = parseFloat(String(drawn[side]));
    if (!Number.isNaN(size)) drawn[side] = `${Math.round(size * devicePixelRatio) / devicePixelRatio}px`;
  }
};

/** A row that grows into its place and folds out of it again, inside an `AnimatePresence`. Its margins belong inside, as padding. */
export function Reveal({ className, children }: { className?: string; children: React.ReactNode }) {
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const away = { ...(!reduce && { height: 0 }), opacity: 0, overflow: "clip" };
  return (
    <motion.div
      // On its way out it is only a picture.
      {...(!present && { inert: "" })}
      className={className}
      initial={away}
      animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
      exit={away}
      transition={{ duration: CHANGE, ease: EASE_SOFT }}
      onUpdate={inWholePixels}
    >
      {children}
    </motion.div>
  );
}

/** Something that fades in and out where it stands, inside an `AnimatePresence` with `popLayout`. */
export const Fade = forwardRef<HTMLDivElement, { className?: string; children: React.ReactNode }>(function Fade({ className, children }, ref) {
  const present = useIsPresent();
  return (
    <motion.div
      ref={ref}
      {...(!present && { inert: "" })}
      className={className}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: CHANGE, ease: EASE_SOFT }}
    >
      {children}
    </motion.div>
  );
});

/** Content that fades over into the next when `id` changes, while the box around it grows or shrinks to fit. */
export function Swap({ id, className, inner, children, ...props }: React.ComponentProps<"span"> & { id: string; inner?: string }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null);
  const width = useRef<number>();
  const resizing = useRef<Animation>();

  useLayoutEffect(() => {
    const el = box.current!;
    // From wherever it is, also in the middle of the last change. At rest it has no width of its own.
    const from = resizing.current?.playState === "running" ? parseFloat(getComputedStyle(el).width) : width.current;
    resizing.current?.cancel();
    const to = (width.current = el.offsetWidth);
    if (reduce || !from || from === to) return;
    resizing.current = el.animate?.([{ width: `${from}px` }, { width: `${to}px` }], { duration: CHANGE * 1000, easing: `cubic-bezier(${EASE_SOFT})` });
  }, [id, reduce]);

  return (
    <span ref={box} {...props} className={`relative ${className ?? ""}`}>
      <AnimatePresence initial={false} mode="popLayout">
        {/* From the top: on the baseline, one with an icon in it is set a little high. */}
        <SwapItem key={id} className={`align-top ${inner ?? ""}`}>{children}</SwapItem>
      </AnimatePresence>
    </span>
  );
}

const SwapItem = forwardRef<HTMLSpanElement, { className?: string; children: React.ReactNode }>(function SwapItem({ className, children }, ref) {
  const present = useIsPresent();
  return (
    <motion.span
      ref={ref}
      {...(!present && { inert: "", "aria-hidden": true })}
      className={className}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: CHANGE, ease: EASE_SOFT }}
    >
      {children}
    </motion.span>
  );
});
