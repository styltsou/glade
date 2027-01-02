import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { inWholePixels } from "@/components/sync/Morph";
import { cn } from "@/lib/utils";

/** As fast as folding a section, with the same curve: `SIDEBAR_COLLAPSE`, in seconds. */
const FOLD = { duration: 0.08, ease: [0.23, 1, 0.32, 1] } as const;
/** Starts with the space and ends just after it. */
const FADE = { duration: 0.12, ease: "linear" } as const;

interface SectionPresenceProps {
  show: boolean;
  /** The end of the sidebar it stands at, which is the side that doesn't move. */
  at: "top" | "bottom";
  children: React.ReactNode;
}

/**
 * A section of the sidebar that comes with its first item and goes with its last. It fades in where
 * it will be, whole, while the notes make way for it: nothing cuts its rows off meanwhile. What is
 * there when this mounts is just there. The space around the section belongs inside, as padding.
 */
export function SectionPresence({ show, ...section }: SectionPresenceProps) {
  return <AnimatePresence initial={false}>{show && <Section {...section} />}</AnimatePresence>;
}

function Section({ at, children }: Omit<SectionPresenceProps, "show">) {
  const present = useIsPresent();
  const closed = useReducedMotion() ? {} : { height: 0 };
  return (
    <motion.div
      // On its way out it is only a picture, which the notes close over.
      {...(!present && { inert: "" })}
      className={cn("flex shrink-0 flex-col", present && at === "bottom" && "justify-end")}
      initial={closed}
      animate={{ height: "auto" }}
      exit={{ ...closed, opacity: 0, overflow: "clip" }}
      transition={FOLD}
      onUpdate={inWholePixels}
    >
      {/* `onUpdate` keeps both on the same clock: left to WebKit, one without the other flashes as it ends. */}
      <motion.div className="shrink-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={FADE} onUpdate={inWholePixels}>
        {children}
      </motion.div>
    </motion.div>
  );
}
