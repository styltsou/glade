import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { focusGroup, makeTab, type Tab } from "@/lib/tabs";
import { FileTree } from "./FileTree";

const initial = useStore.getState();
afterEach(() => { useStore.setState(initial, true); vi.unstubAllGlobals(); });

it("hides PDFs but keeps the folder that only holds them", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const file = (path: string, children?: any[]): any => ({ id: path, name: path, path, is_dir: !!children, children: children ?? [], modified: null, created_at: null, tags: [] });
  useStore.setState({ isVaultLoading: false, entries: [file("papers", [file("papers/x.pdf")]), file("a.md"), file("b.pdf")], expandedFolders: ["papers"], showPdfs: false });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><FileTree /></TooltipProvider>));
  expect(host.textContent).toContain("papers");
  expect(host.textContent).not.toContain(".pdf");
  await act(async () => useStore.getState().setShowPdfs(true));
  expect(host.textContent).toContain("x.pdf");
  expect(host.textContent).toContain("b.pdf");
  act(() => root.unmount());
});

it("offers a quiet button to make a new note when there are none", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const createNote = vi.fn(async () => null);
  useStore.setState({ isVaultLoading: false, isVaultLoaded: true, entries: [], createNote });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><FileTree /></TooltipProvider>));
  expect(host.textContent).toContain("No notes yet");
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "New note")!;
  expect(button.tagName).toBe("BUTTON");
  expect(button.tabIndex).toBe(0);
  expect(button.dataset.variant).toBe("outline");
  await act(async () => button.click());
  expect(createNote).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

describe("what the panes show", () => {
  const file = (path: string, children?: any[]): any => ({ id: path, name: path.split("/").pop(), path, is_dir: !!children, children: children ?? [], modified: null, created_at: null, tags: [] });
  const panes = (...tabs: Tab[]) => ({ groups: tabs.map((tab, i) => ({ id: `g${i}`, tabs: [tab], activeId: tab.id })), focused: 0, ratio: 0.5 });
  const row = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
  const shown = (name: string) => row(name).dataset.shown;
  const dotted = () => [...host.querySelectorAll("[data-holds-focused]")].map((b) => b.textContent);
  let host: HTMLDivElement;
  let unmount: () => void;

  async function show(state: Partial<ReturnType<typeof useStore.getState>>) {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    useStore.setState({ isVaultLoading: false, expandedFolders: [], entries: [file("work", [file("work/ideas", [file("work/ideas/x.md")])]), file("a.md"), file("b.md")], ...state });
    host = document.createElement("div");
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    await act(async () => root.render(<TooltipProvider><FileTree /></TooltipProvider>));
  }
  afterEach(() => unmount());

  it("marks an open folder as it does a file", async () => {
    await show({ tabsState: panes(makeTab(null, "work")) });
    expect(shown("work")).toBe("focused");
    act(() => useStore.setState({ tabsState: panes(makeTab("a.md")) }));
    expect(shown("work")).toBeUndefined();
    expect(shown("a.md")).toBe("focused");
    // The root's overview and the graph are nothing in the tree.
    act(() => useStore.setState({ tabsState: panes(makeTab(null, null)) }));
    expect(host.querySelector("[data-shown]")).toBeNull();
  });

  it("marks the other pane's too, and swaps them with the focus", async () => {
    await show({ tabsState: panes(makeTab("a.md"), makeTab(null, "work")) });
    expect([shown("a.md"), shown("work"), shown("b.md")]).toEqual(["focused", "other", undefined]);
    act(() => useStore.setState((s) => ({ tabsState: focusGroup(s.tabsState, 1) })));
    expect([shown("a.md"), shown("work")]).toEqual(["other", "focused"]);
  });

  it("puts a dot on the closest visible folder of what is folded away, without unfolding it", async () => {
    await show({ tabsState: panes(makeTab("work/ideas/x.md")) });
    expect(dotted()).toEqual(["work"]);
    expect(useStore.getState().expandedFolders).toEqual([]);
    act(() => useStore.setState({ expandedFolders: ["work"] }));
    expect(dotted()).toEqual(["ideas"]);
    act(() => useStore.setState({ expandedFolders: ["work", "work/ideas"] }));
    expect(dotted()).toEqual([]);
    expect(shown("x.md")).toBe("focused");
  });

  it("has no dot for the other pane's, or for a file the tree doesn't list", async () => {
    await show({ tabsState: panes(makeTab("a.md"), makeTab("work/ideas/x.md")) });
    expect(dotted()).toEqual([]);
    act(() => useStore.setState({ tabsState: panes(makeTab("work/.hidden.md")) }));
    expect(dotted()).toEqual([]);
  });

  it("scrolls to what was opened only when it is out of view, and only once", async () => {
    await show({ tabsState: panes(makeTab("a.md")) });
    const box = row("a.md").closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    box.getBoundingClientRect = () => ({ top: 0, bottom: 100 }) as DOMRect;
    const place = (name: string, top: number) => { row(name).getBoundingClientRect = () => ({ top, bottom: top + 30 }) as DOMRect; };
    place("b.md", 60);
    act(() => useStore.setState({ tabsState: panes(makeTab("b.md")) }));
    expect(box.scrollTop).toBe(0);
    place("a.md", 300);
    act(() => useStore.setState({ tabsState: panes(makeTab("a.md")) }));
    expect(box.scrollTop).toBe(238);
    // Scrolled away by hand, then the tree is read again: it stays there.
    box.scrollTop = 0;
    act(() => useStore.setState((s) => ({ entries: [...s.entries] })));
    expect(box.scrollTop).toBe(0);
  });
});
