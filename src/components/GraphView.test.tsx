import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { TooltipProvider } from "./ui/tooltip";
import { GraphView } from "./GraphView";
import { graphFolders } from "./graph/GraphFilterFields";
import type { NoteGraphSnapshot } from "@/lib/graph";

const { invoke, focus, fit, zoom } = vi.hoisted(() => ({ invoke: vi.fn(), focus: vi.fn(), fit: vi.fn(), zoom: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./graph/GraphCanvas", async () => {
  const React = await import("react");
  return { GraphCanvas: React.forwardRef((_props, ref) => {
    React.useImperativeHandle(ref, () => ({ focus, fit, zoom }));
    return <div data-graph-canvas />;
  }) };
});

const initial = useStore.getState();
const snapshot: NoteGraphSnapshot = {
  nodes: [{ path: "a.md", title: "Alpha", tags: [] }, { path: "b.md", title: "Beta", tags: [] }],
  edges: [["a.md", "b.md"]], unreadable: 0, limited: false,
};
let host: HTMLDivElement;
let root: Root;
const render = (path = "/graph-view-test") => act(async () => root.render(<TooltipProvider><GraphView key={path} root={path} /></TooltipProvider>));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(210); });

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  // The result list and the filter dropdowns need both, and jsdom has neither.
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  invoke.mockReset().mockResolvedValue(snapshot);
  focus.mockReset(); fit.mockReset(); zoom.mockReset();
  useStore.setState(initial, true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("refreshes after saves and external changes, coalescing bursts", async () => {
  await render(); await settle();
  expect(host.textContent).toContain("2 notes");
  expect(host.textContent).toContain("1 connection");
  invoke.mockClear();
  await act(async () => {
    useStore.setState({ savedVersion: 1 });
    useStore.setState({ savedVersion: 2, filesVersion: 1 });
  });
  await settle();
  expect(invoke).toHaveBeenCalledExactlyOnceWith("get_note_graph");
});

it("ignores an old root's snapshot when switching folders mid-request", async () => {
  let finish!: (value: NoteGraphSnapshot) => void;
  invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await render("/old"); await settle();
  await render("/new"); await settle();
  await act(async () => finish({ ...snapshot, nodes: [], edges: [] }));
  expect(host.textContent).toContain("2 notes");
  expect(host.textContent).toContain("1 connection");
  expect(host.querySelector("section")?.getAttribute("aria-label")).toBe("Graph of new");
});

it("supports keyboard search and focuses a matching note without replacing the graph", async () => {
  await render(); await settle();
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Beta");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(focus).toHaveBeenCalledWith("b.md");
  expect(host.querySelector("[data-graph-canvas]")).not.toBeNull();
});

it("shows a retry action after a failed snapshot and recovers", async () => {
  invoke.mockRejectedValueOnce("Disk unavailable");
  await render(); await settle();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Disk unavailable");
  const retry = [...host.querySelectorAll("button")].find((b) => b.textContent === "Retry")!;
  await act(async () => retry.click()); await settle();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).toContain("2 notes");
  expect(host.textContent).toContain("1 connection");
});

it("loads the first snapshot without waiting for the refresh debounce", async () => {
  await render("/first-load");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(invoke).toHaveBeenCalledWith("get_note_graph");
  expect(host.textContent).toContain("2 notes");
  expect(host.textContent).toContain("1 connection");
});

async function search(text: string) {
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

it("opens the top result with Ctrl/Cmd+Enter instead of focusing it", async () => {
  const openNote = vi.fn();
  useStore.setState({ openNote } as never);
  await render("/open-result"); await settle();
  const input = await search("alpha");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })));
  expect(openNote).toHaveBeenCalledWith("a.md", "tab");
  expect(focus).not.toHaveBeenCalled();
  expect(input.value).toBe("");
});

it("tells you when nothing matches the search", async () => {
  await render("/no-match"); await settle();
  await search("zzz");
  expect(host.querySelector('[aria-label="Matching notes"]')?.textContent).toBe("No notes or PDFs match.");
});

it("moves through results with the arrow keys while the field keeps the focus", async () => {
  await render("/arrows"); await settle();
  const input = await search("a");
  const picked = () => host.querySelector('[role="option"][aria-selected="true"]')?.textContent;
  expect(picked()).toBe("Alpha");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  expect(picked()).toBe("Beta");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(focus).toHaveBeenCalledExactlyOnceWith("b.md");
});

it("focuses a clicked result, and opens it with Ctrl/Cmd", async () => {
  const openNote = vi.fn();
  useStore.setState({ openNote } as never);
  await render("/click-result"); await settle();
  const click = (ctrlKey: boolean) => act(async () => {
    host.querySelector('[role="option"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey }));
  });
  await search("beta"); await click(false);
  expect(focus).toHaveBeenCalledExactlyOnceWith("b.md");
  expect(openNote).not.toHaveBeenCalled();
  await search("beta"); await click(true);
  expect(openNote).toHaveBeenCalledExactlyOnceWith("b.md", "tab");
});

it("filters with the app's own controls and resets", async () => {
  invoke.mockResolvedValue({ ...snapshot, nodes: [...snapshot.nodes, { path: "Inbox/c.md", title: "Loose", tags: [] }] });
  await render("/filters"); await settle();
  expect(host.textContent).toContain("3 notes");
  await act(async () => (host.querySelector('[aria-label="Graph filters"]') as HTMLButtonElement).click());
  const panel = document.querySelector('[data-slot="popover-content"]')!;
  expect(panel.querySelectorAll('[data-slot="select-trigger"]')).toHaveLength(2);
  const reset = () => [...panel.querySelectorAll("[data-shown] button")].find((b) => b.textContent === "Reset filters") as HTMLButtonElement | undefined;
  expect(reset()).toBeUndefined();
  const unlinked = [...panel.querySelectorAll("label")].find((l) => l.textContent === "Show unlinked notes")!;
  await act(async () => (unlinked.querySelector('[role="checkbox"]') as HTMLButtonElement).click());
  expect(host.textContent).toContain("2 notes");
  await act(async () => reset()!.click());
  expect(host.textContent).toContain("3 notes");
  expect(reset()).toBeUndefined();
});

it("shows PDFs in the graph by default and hides them with the filter", async () => {
  invoke.mockResolvedValue({
    ...snapshot,
    nodes: [...snapshot.nodes, { path: "papers/report.pdf", title: "report.pdf", tags: [] }],
    edges: [...snapshot.edges, ["a.md", "papers/report.pdf"]],
  });
  await render("/pdf-filter"); await settle();
  expect(host.textContent).toContain("2 notes");
  expect(host.textContent).toContain("1 PDF");
  expect(host.textContent).toContain("2 connections");
  await act(async () => (host.querySelector('[aria-label="Graph filters"]') as HTMLButtonElement).click());
  const panel = document.querySelector('[data-slot="popover-content"]')!;
  const pdfs = [...panel.querySelectorAll("label")].find((l) => l.textContent === "Show PDFs")!;
  await act(async () => (pdfs.querySelector('[role="checkbox"]') as HTMLButtonElement).click());
  expect(host.textContent).toContain("2 notes");
  expect(host.textContent).not.toContain("1 PDF");
  expect(host.textContent).toContain("1 connection");
  const reset = [...panel.querySelectorAll("[data-shown] button")].find((b) => b.textContent === "Reset filters") as HTMLButtonElement;
  await act(async () => reset.click());
  expect(host.textContent).toContain("1 PDF");
});

it("draws a line for each folder a folder is in", async () => {
  invoke.mockResolvedValue({ ...snapshot, nodes: [{ path: "Work/Plans/a.md", title: "Plan", tags: [] }], edges: [] });
  await render("/folder-lines"); await settle();
  await act(async () => (host.querySelector('[aria-label="Graph filters"]') as HTMLButtonElement).click());
  const trigger = document.querySelector('[aria-label="Filter graph by folder"]')!;
  await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  const rows = [...document.querySelectorAll('[data-slot="select-item"]')];
  expect(rows.map((row) => [row.textContent, row.querySelectorAll("[data-indent-line]").length])).toEqual([["All folders", 0], ["Work", 0], ["Plans", 1]]);
});

it("lists every folder right above what is in it", () => {
  const notes = ["Work/Plans/a.md", "Work notes/b.md", "Work/c.md", "d.md"].map((path) => ({ path, title: path, tags: [] }));
  expect(graphFolders(notes)).toEqual(["Work", "Work/Plans", "Work notes"]);
});

it("stacks fit below the zoom controls and has no breadcrumb or hint text", async () => {
  await render("/controls"); await settle();
  const stack = host.querySelector('[aria-label="Zoom in"]')!.parentElement!;
  expect([...stack.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Zoom in", "Zoom out", "Fit graph"]);
  await act(async () => (host.querySelector('[aria-label="Fit graph"]') as HTMLButtonElement).click());
  await act(async () => (host.querySelector('[aria-label="Zoom in"]') as HTMLButtonElement).click());
  expect(fit).toHaveBeenCalledOnce();
  expect(zoom).toHaveBeenCalledWith("in");
  expect(host.querySelector("nav")).toBeNull();
  expect(host.textContent).not.toContain("Scroll to zoom");
});
