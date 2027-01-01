import { useState, type ReactNode } from "react";
import { ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { ActionIcon } from "@/components/ActionIcon";
import { EASE_SOFT, Reveal } from "@/components/sync/Morph";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A titled group of settings: plain rows, kept apart by space alone. A note about the whole group goes
 * in `description`, under the title, and a button for the whole group in `action`, across from it.
 */
export function Section({ heading, description, action, children }: { heading: string; description?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-label={heading}>
      <div className="flex items-center justify-between">
        <h3 className="text-[14px] leading-6 font-semibold">{heading}</h3>
        {action && <div className="-my-1 flex">{action}</div>}
      </div>
      {description && <p className="mt-0.5 mb-2 max-w-[68ch] text-[12px] leading-[1.5] text-muted-foreground">{description}</p>}
      {children}
    </section>
  );
}

/** One setting: label and optional hint on the left, its control on the right. */
export function Row({ icon, label, hint, children }: { icon?: ReactNode; label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-12 items-center gap-8 py-2">
      {icon && <div className="-mr-5 flex shrink-0">{icon}</div>}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] leading-5">{label}</div>
        {hint && <div className="mt-0.5 max-w-[60ch] text-[12px] leading-[1.5] text-muted-foreground">{hint}</div>}
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

/** Something that takes a moment and may fail, with the failure to show beside it. */
export function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, attempt };
}

/**
 * Something to fill in or decide, under the item it belongs to. What it is for is the primary action, at the right.
 * It grows out of the row and shrinks back into it, inside an `AnimatePresence`.
 */
export function Panel({ className, children, ...props }: { className?: string; children: ReactNode; role?: string; "aria-label"?: string }) {
  const present = useIsPresent();
  const reduceMotion = useReducedMotion();
  const away = reduceMotion ? { opacity: 0 } : { height: 0, marginTop: 0, marginBottom: 0, opacity: 0 };
  return (
    <motion.div
      {...props}
      // On its way out it can't be answered any more.
      {...(!present && { inert: "" })}
      initial={away}
      animate={{ height: "auto", marginTop: 4, marginBottom: 12, opacity: 1, transition: { duration: 0.2, ease: EASE_SOFT } }}
      exit={{ ...away, transition: { duration: 0.14, ease: EASE_SOFT } }}
      // Runs the fade in step with the height. Left to WebKit, one without the other flashes as it ends.
      onUpdate={() => {}}
      // Clipped rather than hidden, or the field that takes the focus scrolls the box while it is still small.
      className={cn("mx-3.5 overflow-clip rounded-lg bg-foreground/[0.04]", className)}
    >
      <div className="p-4">{children}</div>
    </motion.div>
  );
}
export const PANEL_ACTIONS = "mt-4 flex items-center justify-end gap-2";

/** The buttons of a row, away while its panel is open. They keep their room, so the row stays as it is. */
export const RowActions = ({ away, children }: { away: boolean; children: ReactNode }) =>
  <div className={cn("flex gap-2 duration-100", away ? "invisible opacity-0 transition-[opacity,visibility]" : "transition-opacity")}>{children}</div>;

export const ErrorLine = ({ className = UNDER_ITEM, children }: { className?: string; children: string }) => (
  <AnimatePresence initial={false}>
    {children && <Reveal><p role="alert" className={cn(className, "text-[12px] leading-[1.5] break-words whitespace-pre-wrap text-destructive")}>{children}</p></Reveal>}
  </AnimatePresence>
);

/** The buttons of a row as they come and go with its state: what is at the right end stays where it is. */
export const Actions = ({ children }: { children: ReactNode }) => (
  <div className="relative flex shrink-0 items-center">
    <AnimatePresence initial={false} mode="popLayout" anchorX="right">{children}</AnimatePresence>
  </div>
);

/** Keeps its width while it works: the spinner stands where the label was. */
export function ActionButton({ busy, disabled, children, ...props }: React.ComponentProps<typeof Button> & { busy?: boolean }) {
  return (
    <Button variant="outline" size="sm" disabled={busy || disabled} aria-busy={busy || undefined} {...props}>
      {busy && <LoaderCircle aria-hidden className="absolute size-3.5 motion-safe:animate-spin" />}
      <span className={cn(busy && "opacity-0")}>{children}</span>
    </Button>
  );
}

/** Does over what failed, or what `children` shows as its icon. */
export const AgainButton = ({ label, busy, disabled, children, ...props }: React.ComponentProps<typeof Button> & { label: string; busy?: boolean }) => (
  <Tip label={label}>
    <Button variant="outline" size="icon-sm" {...props} aria-label={label} aria-busy={busy || undefined} disabled={busy || disabled}>
      {busy ? <LoaderCircle aria-hidden className="motion-safe:animate-spin" /> : children ?? <ActionIcon action="sync-now" line={RefreshCw} />}
    </Button>
  </Tip>
);

/** One account, folder or agent in a list: a mark, a name with its state in a pill, a quiet line, its actions. What opens under it goes in `children`. */
export function Item({ icon, name, pill, detail, actions, children }: {
  icon: ReactNode; name: string; pill?: ReactNode; detail?: ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className="assistant-agent-item">
      <div className="assistant-agent-row">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="assistant-agent-name"><span className="truncate">{name}</span>{pill}</div>
          {detail && <div className="assistant-agent-detail">{detail}</div>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}
/** Below an item's row, in line with its text. */
export const UNDER_ITEM = "pr-3.5 pb-3 pl-15";

/** A failure inside a panel. */
export const PanelError = ({ children }: { children: string }) =>
  children ? <p role="alert" className="mt-2 text-[12px] leading-[1.5] break-words text-destructive">{children}</p> : null;

/** One of a few to pick from. Picking is all it takes. */
export function Choice({ icon, hint, busy, children, ...props }: React.ComponentProps<"button"> & { icon: ReactNode; hint?: ReactNode; busy?: boolean }) {
  return (
    <button type="button" {...props} aria-busy={busy || undefined} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-none transition-colors duration-100 hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px]">{children}</span>
        {hint && <span className="block truncate text-[12px] text-muted-foreground">{hint}</span>}
      </span>
      {busy ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" /> : <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
    </button>
  );
}
