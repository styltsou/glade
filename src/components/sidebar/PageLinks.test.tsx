import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { focusGroup, initialTabs, openToTheSide } from "@/lib/tabs";
import { useStore } from "@/store";
import { PageLinks } from "./PageLinks";

const initial = useStore.getState();
let host: HTMLElement;
let root: Root;
const link = (label: string) => [...host.querySelectorAll("button")].find((button) => button.textContent === label)!;
const current = () => [...host.querySelectorAll('[aria-current="page"]')].map((button) => button.textContent);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ target: { kind: "folder", path: "/home/me/Notes" }, tabsState: initialTabs() });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<TooltipProvider><PageLinks /></TooltipProvider>));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

it("opens each page in one tab, and marks the one that is shown", () => {
  expect(current()).toEqual([]);
  act(() => link("Calendar").click());
  expect(current()).toEqual(["Calendar"]);
  act(() => link("Graph").click());
  expect(current()).toEqual(["Graph"]);
  act(() => link("Calendar").click());
  expect(current()).toEqual(["Calendar"]);
  expect(useStore.getState().tabsState.groups[0].tabs.filter((tab) => tab.calendar)).toHaveLength(1);
});

it("marks the other pane's page more lightly", () => {
  act(() => link("Graph").click());
  act(() => useStore.setState((s) => ({ tabsState: openToTheSide(s.tabsState, "a.md") })));
  expect(current()).toEqual([]);
  expect(link("Graph").className).toContain("bg-foreground/[0.035]");
  act(() => useStore.setState((s) => ({ tabsState: focusGroup(s.tabsState, 0) })));
  expect(current()).toEqual(["Graph"]);
});
