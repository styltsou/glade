import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keepOnDoubleClick } from "@/lib/doubleOpen";
import * as T from "@/lib/tabs";
import { useStore } from "@/store";

const initial = useStore.getState();
const click = { clientX: 10, clientY: 10, detail: 1 };
const paths = () => useStore.getState().tabsState.groups.map((group) => group.tabs.map((tab) => tab.path ?? (tab.calendar ? "calendar" : null)));
const show = (tabsState: T.TabsState, path: string) => () => useStore.setState({ tabsState: T.openInActive(tabsState, path) });
const press = (init: MouseEventInit = {}) => {
  const event = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10, ...init });
  document.body.dispatchEvent(event);
  window.dispatchEvent(new MouseEvent("pointerup"));
  return event;
};

beforeEach(() => {
  vi.useFakeTimers();
  useStore.setState({ ...initial, syncFocusedNote: async () => {} }, true);
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  useStore.setState(initial, true);
});

it("puts back what was there and gives the note a tab of its own", () => {
  const before = T.initialTabs("a.md");
  useStore.setState({ tabsState: before });
  keepOnDoubleClick(click, "b.md", show(before, "b.md"));
  expect(paths()).toEqual([["b.md"]]);
  expect(press().defaultPrevented).toBe(true);
  expect(paths()).toEqual([["a.md", "b.md"]]);
  expect(T.focusedPath(useStore.getState().tabsState)).toBe("b.md");
  // The first tab's history is as it was.
  expect(useStore.getState().tabsState.groups[0].tabs[0].back).toBeUndefined();
});

it("keeps the calendar, also beside a split", () => {
  const before = T.openPage(T.initialTabs("a.md"), "calendar");
  useStore.setState({ tabsState: before });
  keepOnDoubleClick(click, "b.md", () => useStore.setState({ tabsState: T.openFromCalendar(before, "b.md") }), "calendar");
  press();
  expect(paths().flat()).toContain("calendar");
  expect(T.focusedPath(useStore.getState().tabsState)).toBe("b.md");
});

it("is a single click when the next press is late, elsewhere, or from the keyboard", () => {
  const before = T.initialTabs("a.md");
  for (const [first, wait, second] of [[click, 600, {}], [click, 0, { clientX: 40 }], [click, 0, { ctrlKey: true }], [{ ...click, detail: 0 }, 0, {}]] as const) {
    useStore.setState({ tabsState: before });
    keepOnDoubleClick(first, "b.md", show(before, "b.md"));
    vi.advanceTimersByTime(wait);
    expect(press(second).defaultPrevented).toBe(false);
    expect(paths()).toEqual([["b.md"]]);
  }
});
