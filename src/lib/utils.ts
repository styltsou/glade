import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Sidebar sections that fold open and shut (folders, tags, pinned) share one
 * speed and curve, so they all feel alike. They are toggled often, so they are
 * quick, on a strong ease-out that moves at once. Pair with
 * `grid-rows-[1fr] opacity-100` / `grid-rows-[0fr] opacity-0`.
 */
export const SIDEBAR_COLLAPSE = "grid transition-[grid-template-rows,opacity] duration-[80ms] ease-[var(--ease-ui)]";

/**
 * The heading of a section in the sidebar. Everything there starts 16px in: 6px beside a row, 10px in
 * it. What is at a heading's right end is centered over the chevrons, 23px from the edge.
 */
export const SIDEBAR_HEADING = "text-[13px] font-medium text-muted-foreground";

/**
 * The space before a section of the sidebar, which is all that separates it from the one above.
 * It is padding, so that a section that slides away takes it along.
 * Rows are 2px apart and a heading is 4px from its first row, so it reads as part of what follows.
 */
export const SIDEBAR_SECTION = "pt-4";

/** Anything to click in the sidebar, under the pointer and pressed. Goes with `rounded-lg`. */
export const SIDEBAR_HOVER = "transition-colors hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/[0.09]";
/** A row that isn't shown in a pane. Its context menu is open in a `group/menu`. */
export const SIDEBAR_ROW = `text-sidebar-foreground ${SIDEBAR_HOVER} group-data-[state=open]/menu:bg-foreground/[0.09] group-data-[state=open]/menu:text-foreground`;
/** The row of what a pane shows. The other pane's is much quieter: only one row says where you are. */
export const SIDEBAR_SHOWN_ROW = {
  focused: "bg-foreground/[0.09] text-foreground shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.04)]",
  other: `bg-foreground/[0.035] ${SIDEBAR_ROW}`,
};

/** The chevron that turns with a `SIDEBAR_COLLAPSE` section. */
export const SIDEBAR_CHEVRON = "transition-transform duration-[80ms] ease-[var(--ease-ui)]";
