import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { inWholePixels } from "@/components/sync/Morph";

/** As fast as folding a section, with the same curve: `SIDEBAR_COLLAPSE`, in seconds. */
const FOLD = { duration: 0.08, ease: [0.23, 1, 0.32, 1] } as const;

/**
 * A section of the sidebar that comes with its first item and goes with its last. Its space opens
 * before it fades in, in one piece: its rows are never seen cut off, as if uncovered from the top.
 * What is there when this mounts is just there. The space around the section belongs inside, as padding.
 */
export function SectionPresence({ show, children }: { show: boolean; children: React.ReactNode }) {
  return <AnimatePresence initial={false}>{show && <Section>{children}</Section>}</AnimatePresence>;
}

function Section({ children }: { children: React.ReactNode }) {
  const present = useIsPresent();
  const closed = useReducedMotion() ? {} : { height: 0 };
  return (
    <motion.div
      // On its way out it is only a picture.
      {...(!present && { inert: "" })}
      className="shrink-0"
      initial={{ ...closed, overflow: "clip" }}
      animate={{ height: "auto", transitionEnd: { overflow: "visible" } }}
      exit={{ ...closed, opacity: 0, overflow: "clip" }}
      transition={FOLD}
      onUpdate={inWholePixels}
    >
      {/* `onUpdate` keeps both on the same clock: left to WebKit, one without the other flashes as it ends. */}
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ ...FOLD, delay: FOLD.duration / 2 }} onUpdate={inWholePixels}>
        {children}
      </motion.div>
    </motion.div>
  );
}
