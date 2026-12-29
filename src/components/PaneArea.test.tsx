import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as T from "@/lib/tabs";
import { PaneArea } from "./PaneArea";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const initial = useStore.getState();
afterEach(() => { useStore.setState(initial, true); vi.unstubAllGlobals(); });

const file = (path: string, children?: any[]): any => ({ id: path, name: path, path, is_dir: !!children, children: children ?? [], modified: null, created_at: null, tags: [] });
const card = (path: string): any => ({ id: path, path, title: path, tags: [], modified: null, preview: "", excerpt: "", pinned: false });

it("shows each pane its own folder, whichever pane has focus", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  invoke.mockImplementation(async (command: string, args: any) =>
    command === "get_notes_in_folder" ? [card(`${args.folder ?? "root"}.md`)] : []);
  useStore.setState({
    target: { kind: "folder", path: "/v" },
    isVaultLoaded: true,
    isVaultLoading: false,
    entries: [file("One", [file("One/x.md")]), file("Two", [file("Two/y.md")])],
    tabsState: T.openFolderToTheSide(T.openFolder(T.rootTabs(), "One"), "Two"),
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><PaneArea /></TooltipProvider>));
  const panes = () => [...host.querySelectorAll("[data-pane-index]")].map((pane) => [
    pane.querySelector("h1")!.textContent,
    ...[...pane.querySelectorAll("section [role=button]")].map((c) => c.textContent!.split(".md")[0]),
  ]);

  expect(panes()).toEqual([["One", "One"], ["Two", "Two"]]);
  await act(async () => useStore.getState().focusGroup(0));
  expect(panes()).toEqual([["One", "One"], ["Two", "Two"]]);
  // Moving one pane to another folder leaves the other where it was.
  await act(async () => useStore.getState().openFolderTab(null));
  expect(panes()).toEqual([["v", "One1 note", "Two1 note", "root"], ["Two", "Two"]]);
  act(() => root.unmount());
});
