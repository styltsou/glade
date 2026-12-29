import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { TooltipProvider } from "./ui/tooltip";
import { GraphView } from "./GraphView";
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
  expect(host.querySelector('[aria-label="Matching notes"]')?.textContent).toBe("No notes match.");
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
