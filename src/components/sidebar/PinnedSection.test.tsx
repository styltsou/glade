import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

import { useStore } from "@/store";
import { makeTab } from "@/lib/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PinnedSection } from "./PinnedSection";

const initial = useStore.getState();
const pin = (path: string, title: string, is_dir = false): any => ({ id: path, path, title, tags: [], modified: null, preview: "", excerpt: "", pinned: true, is_dir });
const navigateToFolder = vi.fn();
const selectNote = vi.fn(async () => {});
const openDelete = vi.fn();
let host: HTMLDivElement;
let root: Root;

const row = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const openMenu = (name: string) =>
  act(async () => void row(name).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  navigateToFolder.mockClear();
  selectNote.mockClear();
  openDelete.mockClear();
  useStore.setState({
    navigateToFolder,
    selectNote,
    openDelete,
    pinnedNotesCollapsed: false,
    isVaultLoading: false,
    isPinnedLoaded: true,
    pinnedNotes: [pin("work/v1.2", "v1.2", true), pin("plan.md", "The Plan")],
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<TooltipProvider><PinnedSection /></TooltipProvider>));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

it("opens a pinned folder's overview, and a pinned note as a note", () => {
  act(() => row("v1.2").click());
  expect(navigateToFolder).toHaveBeenCalledExactlyOnceWith("work/v1.2");
  expect(selectNote).not.toHaveBeenCalled();
  act(() => row("The Plan").click());
  expect(selectNote).toHaveBeenCalledExactlyOnceWith("plan.md");
  expect(navigateToFolder).toHaveBeenCalledOnce();
});

it("folds from its heading", () => {
  expect(row("Pinned").getAttribute("aria-expanded")).toBe("true");
  act(() => row("Pinned").click());
  expect(row("Pinned").getAttribute("aria-expanded")).toBe("false");
  expect(useStore.getState().pinnedNotesCollapsed).toBe(true);
});

it("marks the pinned folder that is open", () => {
  expect(row("v1.2").classList).not.toContain("bg-foreground/[0.09]");
  const tab = makeTab(null, "work/v1.2");
  act(() => useStore.setState({ tabsState: { groups: [{ id: "g", tabs: [tab], activeId: tab.id }], focused: 0, ratio: 0.5 } }));
  expect(row("v1.2").classList).toContain("bg-foreground/[0.09]");
});

it("gives a pinned folder a folder's actions", async () => {
  await openMenu("v1.2");
  expect(menuItems().map((i) => i.textContent)).toEqual([
    "Open in new tabCtrl+Click", "Open to the sideAlt+Click", "Unpin folder", expect.stringContaining("Rename folder"), "Reveal in file manager", "Copy path", "Delete folder",
  ]);
  await act(async () => menuItems()[6].click());
  expect(openDelete).toHaveBeenCalledExactlyOnceWith("work/v1.2", "v1.2", true);
});

it("opens pins in a new tab or to the side with the tree's keys", () => {
  const openNote = vi.fn(async () => {});
  const openFolderInNewTab = vi.fn();
  const openFolderToSide = vi.fn();
  act(() => useStore.setState({ openNote, openFolderInNewTab, openFolderToSide }));
  const fire = (name: string, type: string, init: MouseEventInit) =>
    act(() => void row(name).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })));
  for (const name of ["v1.2", "The Plan"]) {
    fire(name, "click", { ctrlKey: true });
    fire(name, "click", { metaKey: true });
    fire(name, "auxclick", { button: 1 });
    fire(name, "click", { altKey: true });
    // The right button is the menu's.
    fire(name, "auxclick", { button: 2 });
  }
  expect(openFolderInNewTab.mock.calls).toEqual([["work/v1.2"], ["work/v1.2"], ["work/v1.2"]]);
  expect(openFolderToSide.mock.calls).toEqual([["work/v1.2"]]);
  expect(openNote.mock.calls).toEqual([["plan.md", "tab"], ["plan.md", "tab"], ["plan.md", "tab"], ["plan.md", "side"]]);
  expect(navigateToFolder).not.toHaveBeenCalled();
  expect(selectNote).not.toHaveBeenCalled();
});

it("is just there when a folder opens, and slides for the first and the last pin", async () => {
  const section = () => row("Pinned")?.closest<HTMLElement>(".shrink-0[style]");
  const pins = useStore.getState().pinnedNotes;
  // Another folder: nothing is known yet, then its pins come in.
  act(() => useStore.setState({ pinnedNotes: [], isPinnedLoaded: false }));
  expect(row("Pinned")).toBeUndefined();
  act(() => useStore.setState({ pinnedNotes: pins, isPinnedLoaded: true }));
  expect(section()!.style.height).toBe("auto");

  // The last one goes: it stays for as long as it takes to fold away.
  act(() => useStore.setState({ pinnedNotes: [] }));
  expect(row("The Plan")).toBeDefined();
  expect(section()!.hasAttribute("inert")).toBe(true);
  await vi.waitFor(() => expect(row("Pinned")).toBeUndefined());

  // The first one comes back in from nothing.
  act(() => useStore.setState({ pinnedNotes: pins }));
  expect(section()!.style.height).toBe("0px");
  // Not seen until there is room for all of it.
  expect((section()!.firstElementChild as HTMLElement).style.opacity).toBe("0");
  await vi.waitFor(() => expect(section()!.style.height).toBe("auto"));
});
