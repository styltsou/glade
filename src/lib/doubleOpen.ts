import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import * as T from "@/lib/tabs";
import { useStore } from "@/store";

/** How soon, in ms, and how near, in px, a second press makes a double click. */
const WITHIN_MS = 500;
const NEAR = 6;

let disarm = () => {};

/**
 * A click opens at once. A second one then keeps what was there and moves `path` to a tab of its own.
 * The second press is watched for on the window: what was clicked may be gone by then, as the calendar
 * is once it has opened a note.
 */
export function keepOnDoubleClick(
  click: { clientX: number; clientY: number; detail: number },
  path: string,
  open: () => void,
  from: "sidebar" | "calendar" = "sidebar",
): void {
  disarm();
  const { tabsState: before, entries } = useStore.getState();
  open();
  // The keyboard's click has no place on screen and no double.
  if (!click.detail) return;

  const onPress = (event: PointerEvent) => {
    disarm();
    const near = Math.hypot(event.clientX - click.clientX, event.clientY - click.clientY) <= NEAR;
    if (!near || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    swallow(event);
    keep(before, entries, path, from);
  };
  const timer = setTimeout(() => disarm(), WITHIN_MS);
  disarm = () => {
    clearTimeout(timer);
    window.removeEventListener("pointerdown", onPress, true);
    window.removeEventListener("keydown", disarm, true);
    disarm = () => {};
  };
  window.addEventListener("pointerdown", onPress, true);
  window.addEventListener("keydown", disarm, true);
}

/** The second press does nothing else: not in what has appeared under it, and not a click on what was there. */
function swallow(press: PointerEvent) {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  stop(press);
  const kinds = ["click", "dblclick"];
  kinds.forEach((kind) => window.addEventListener(kind, stop, true));
  // Both come right after the release, if they come.
  window.addEventListener("pointerup", () => setTimeout(() => kinds.forEach((kind) => window.removeEventListener(kind, stop, true))), { once: true, capture: true });
}

function keep(before: T.TabsState, listed: ReturnType<typeof useStore.getState>["entries"], path: string, from: "sidebar" | "calendar") {
  let base = before;
  // From the calendar in a split, the note goes to the other pane, as with one click.
  const calendar = before.groups.findIndex((group) => T.activeTabOf(group).calendar);
  if (from === "calendar" && before.groups.length > 1 && calendar >= 0) base = { ...base, focused: calendar === 0 ? 1 : 0 };
  // An untouched new note goes once it is left: nothing to put back then.
  const was = T.focusedPath(before);
  if (was && findEntryByPath(listed, was) && !findEntryByPath(useStore.getState().entries, was)) base = T.removePath(base, was);
  useStore.getState().openKept(base, path);
}
