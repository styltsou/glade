/** Shared by the board and by what follows the pointer while dragging, so they match. */
export const COLUMN = "flex max-h-full w-72 shrink-0 flex-col rounded-xl bg-[color-mix(in_srgb,hsl(var(--muted))_70%,hsl(var(--background)))] dark:bg-card";
export const CARD = "flex shrink-0 items-start gap-2 rounded-lg border border-border/80 bg-background px-3 py-2.5 shadow-xs dark:bg-muted";
export const CARD_TEXT = "text-[15px] leading-6";
export const COLUMN_HEAD = "flex h-11 shrink-0 items-center gap-2";
export const COLUMN_NAME = "text-[15px] font-semibold";
export const COUNT = "text-[13px] text-muted-foreground tabular-nums";
/** Picked up: it rises a little, from where it lay, and lies down again as it lands. */
export const LIFTED = "cursor-grabbing shadow-lg transition-[scale,rotate,box-shadow] duration-150 ease-out scale-[1.02] starting:scale-100 starting:shadow-xs in-data-landing:scale-100 in-data-landing:shadow-xs in-data-landing:duration-100 motion-reduce:scale-100";
/** A card held by one point hangs a little askew. */
export const TILTED = "rotate-3 starting:rotate-0 in-data-landing:rotate-0 motion-reduce:rotate-0";
/** The cards under it, fanned out from the same point. */
export const UNDER = [
  "transition-[rotate] duration-150 ease-out",
  "transition-[rotate] duration-150 ease-out -rotate-3 starting:rotate-0 in-data-landing:rotate-0 in-data-landing:duration-100",
];
/** A small button lying on a picture, whatever is in it. */
export const ON_PICTURE = "flex size-6 items-center justify-center rounded-md bg-background/85 text-foreground shadow-xs outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring/50";
