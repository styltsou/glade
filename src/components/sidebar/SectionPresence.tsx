import { useRef } from "react";
import { AnimatePresence, motion, useIsPresent, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { inWholePixels } from "@/components/sync/Morph";
import { cn } from "@/lib/utils";

/** Most of the way is done in the first third, and the rest is a soft landing. */
const EASE = [0.32, 0.72, 0, 1] as const;
const ENTER = { duration: 0.24, ease: EASE };
/** Going is quicker: there is nothing left to look at. */
const LEAVE = { duration: 0.18, ease: EASE };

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
  return <AnimatePresence initial={false}>{show && <Section {...section} />}</AnimatePresence>;
}

function Section({ at, children }: Omit<SectionPresenceProps, "show">) {
  const present = useIsPresent();
  const closed = useReducedMotion() ? { opacity: 0 } : { height: 0 };
  const inner = useRef<HTMLDivElement>(null);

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
      animate={{ height: "auto", opacity: 1, transition: ENTER }}
      exit={{ ...closed, transition: LEAVE }}
      onUpdate={inWholePixels}
    >
      <motion.div ref={inner} className="shrink-0" style={{ opacity, y }}>{children}</motion.div>
    </motion.div>
  );
}
