import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { VaultEntry } from "@/types";
import { FileTreeNode } from "./FileTreeNode";

const initial = useStore.getState();
const folder = { name: "docs", path: "docs", is_dir: true, children: [] } as unknown as VaultEntry;
const navigateToFolder = vi.fn();
let host: HTMLDivElement;
let root: Root;

const click = (detail: number) =>
  act(() => void host.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })));
const doubleClick = () => {
  click(1);
  click(2);
  act(() => void host.querySelector("button")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 })));
};
const expanded = () => useStore.getState().expandedFolders.includes("docs");

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  navigateToFolder.mockClear();
  useStore.setState({ expandedFolders: [], navigateToFolder });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<TooltipProvider><FileTreeNode entry={folder} /></TooltipProvider>));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

it("expands and collapses a folder on separate clicks, without opening it", () => {
  click(1);
  expect(expanded()).toBe(true);
  click(1);
  expect(expanded()).toBe(false);
  expect(navigateToFolder).not.toHaveBeenCalled();
});

it("opens a folder on double-click, and only the first click toggles it", () => {
  doubleClick();
  expect(navigateToFolder).toHaveBeenCalledExactlyOnceWith("docs");
  expect(expanded()).toBe(true);
});

it("leaves an expanded folder collapsed by the first click of a double-click", () => {
  act(() => useStore.setState({ expandedFolders: ["docs"] }));
  doubleClick();
  expect(navigateToFolder).toHaveBeenCalledOnce();
  expect(expanded()).toBe(false);
});

it("toggles from the keyboard, whose clicks have no count", () => {
  click(0);
  expect(expanded()).toBe(true);
});
