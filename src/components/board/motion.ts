/** The app's --ease-ui, for what is animated from code. */
export const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";
/** The same, as Motion takes it. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** Cards making room for another, and a column growing or shrinking with them. In milliseconds. */
export const SHIFT = 150;
/** A checklist item, or a whole checklist, coming and going. Often several in a row, so quicker. */
export const ITEM_IN = 120;
export const ITEM_OUT = 100;
/** Columns changing places, which is further. */
export const GLIDE = 220;
/** What was carried, going from where it was let go into its place. */
export const LAND = 100;
