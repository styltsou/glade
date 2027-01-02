import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TagsSection } from "./TagsSection";

const initial = useStore.getState();
const tags = [{ name: "travel", count: 2 }];
let host: HTMLDivElement;
let root: Root;
const heading = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Tags");
const section = () => heading()!.closest<HTMLElement>(".shrink-0[style]")!;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<TooltipProvider><TagsSection /></TooltipProvider>));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

it("is just there when a folder opens, and slides for the first and the last tag", async () => {
  expect(heading()).toBeUndefined();
  act(() => useStore.setState({ tags, isTagsLoaded: true }));
  expect(section().style.height).toBe("auto");

  act(() => useStore.setState({ tags: [] }));
  expect(section().hasAttribute("inert")).toBe(true);
  await vi.waitFor(() => expect(heading()).toBeUndefined());

  act(() => useStore.setState({ tags }));
  expect(section().style.height).toBe("0px");
  // Not seen until there is room for all of it.
  expect((section().firstElementChild as HTMLElement).style.opacity).toBe("0");
  await vi.waitFor(() => expect(section().style.height).toBe("auto"));
});
