import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { inWholePixels } from "@/components/sync/Morph";
import { cn } from "@/lib/utils";

/** Coming and going alike. Most of the way is done in the first third, and the rest is a soft landing. */
const MOVE = { duration: 0.18, ease: [0.32, 0.72, 0, 1] } as const;

/** How far a section drifts into its place. */
const DRIFT = 8;

interface SectionPresenceProps {
  show: boolean;
  /** The end of the sidebar it stands at, which is the side that doesn't move. */
  at: "top" | "bottom";
  children: React.ReactNode;
}

/**
 * A section of the sidebar that comes with its first item and goes with its last, in one movement
 * with the notes that make way for it. What is there when this mounts is just there. The space
 * around the section belongs inside, as padding.
 */
export function SectionPresence({ show, ...section }: SectionPresenceProps) {
  const mounted = useRef(false);
  useEffect(() => void (mounted.current = true), []);
  return <AnimatePresence initial={false}>{show && <Section arrives={mounted.current} {...section} />}</AnimatePresence>;
}

function Section({ arrives, at, children }: Omit<SectionPresenceProps, "show"> & { arrives: boolean }) {
  const present = useIsPresent();
  const closed = useReducedMotion() ? { opacity: 0 } : { height: 0 };
  const inner = useRef<HTMLDivElement>(null);
  // Mounting the rows takes a frame or two. Begun along with that, the movement would skip its start and jump.
  const [ready, setReady] = useState(!arrives);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Only the space is animated. All else follows from how much of it there is, so nothing can get
  // out of step, also when the section is called back half-way.
  const height = useMotionValue<number | string>(0);
  const open = useTransform(height, (now) => {
    const size = parseFloat(String(now));
    return Number.isNaN(size) ? 1 : size && Math.min(1, size / (inner.current?.offsetHeight || size));
  });
  // Whole from the start, and hardly there until the notes are clear of its last row.
  const opacity = useTransform(open, (now) => now ** 5);
  const y = useTransform(open, [0, 1], [at === "top" ? -DRIFT : DRIFT, 0]);

  return (
    <motion.div
      // On its way out it is only a picture.
      {...(!present && { inert: "" })}
      className={cn("flex shrink-0 flex-col", at === "bottom" && "justify-end")}
      style={{ height }}
      initial={closed}
      animate={ready ? { height: "auto", opacity: 1 } : closed}
      exit={closed}
      transition={MOVE}
      onUpdate={inWholePixels}
    >
      <motion.div ref={inner} className="shrink-0" style={{ opacity, y }}>{children}</motion.div>
    </motion.div>
  );
}
