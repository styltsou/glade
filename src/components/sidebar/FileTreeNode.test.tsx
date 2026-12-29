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

it("opens a folder in a new tab or to the side with a modifier, as notes do, without folding it", () => {
  const openFolderInNewTab = vi.fn();
  const openFolderToSide = vi.fn();
  act(() => useStore.setState({ openFolderInNewTab, openFolderToSide }));
  const fire = (type: string, init: MouseEventInit) =>
    act(() => void host.querySelector("button")!.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })));
  fire("click", { ctrlKey: true, detail: 1 });
  fire("click", { metaKey: true, detail: 1 });
  fire("auxclick", { button: 1 });
  expect(openFolderInNewTab.mock.calls).toEqual([["docs"], ["docs"], ["docs"]]);
  fire("click", { altKey: true, detail: 1 });
  expect(openFolderToSide).toHaveBeenCalledExactlyOnceWith("docs");
  // A double-click with the key held doesn't also open it in the current tab.
  fire("dblclick", { ctrlKey: true, detail: 2 });
  expect(navigateToFolder).not.toHaveBeenCalled();
  expect(expanded()).toBe(false);
});

it("says in the folder's menu which click does the same", async () => {
  await act(async () => void host.querySelector("button")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);
  expect(items.slice(0, 3)).toEqual(["Open folderDouble-click", "Open in new tabCtrl+Click", "Open to the sideAlt+Click"]);
});
