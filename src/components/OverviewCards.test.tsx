import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FolderCard } from "./FolderCard";
import { NoteCard } from "./NoteCard";

const initial = useStore.getState();
const openNote = vi.fn(async () => {});
const selectNote = vi.fn(async () => {});
const setCurrentFolder = vi.fn();
const openFolderInNewTab = vi.fn();
const openFolderToSide = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  for (const fn of [openNote, selectNote, setCurrentFolder, openFolderInNewTab, openFolderToSide]) fn.mockClear();
  useStore.setState({ openNote, selectNote, setCurrentFolder, openFolderInNewTab, openFolderToSide });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
  vi.unstubAllGlobals();
});

const render = (card: React.ReactNode) => act(() => root.render(<TooltipProvider>{card}</TooltipProvider>));
const target = () => host.querySelector<HTMLElement>("[role=button]")!;
const click = (init: MouseEventInit = {}) => act(() => void target().dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })));
async function menu() {
  await act(async () => void target().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  return [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);
}

it("opens a folder's card where its menu says each click does", async () => {
  render(<FolderCard folder={{ id: "work", name: "work", path: "work", is_dir: true, children: [], modified: null, created_at: null, tags: [] } as any} />);
  click();
  expect(setCurrentFolder).toHaveBeenCalledExactlyOnceWith("work");
  click({ ctrlKey: true });
  expect(openFolderInNewTab).toHaveBeenCalledExactlyOnceWith("work");
  click({ altKey: true });
  expect(openFolderToSide).toHaveBeenCalledExactlyOnceWith("work");
  expect(setCurrentFolder).toHaveBeenCalledOnce();
  expect((await menu()).slice(0, 3)).toEqual(["Open folder", "Open in new tabCtrl+Click", "Open to the sideAlt+Click"]);
});

it("opens a note's card where its menu says each click does", async () => {
  render(<NoteCard card={{ id: "a.md", path: "a.md", title: "A", tags: [], modified: null, preview: "", excerpt: "", pinned: false }} />);
  click();
  expect(selectNote).toHaveBeenCalledOnce();
  click({ ctrlKey: true });
  click({ altKey: true });
  expect(openNote.mock.calls.map((call: unknown[]) => call.slice(0, 2))).toEqual([["a.md", "tab"], ["a.md", "side"]]);
  expect(selectNote).toHaveBeenCalledOnce();
  expect((await menu()).slice(0, 2)).toEqual(["Open in new tabCtrl+Click", "Open to the sideAlt+Click"]);
});
