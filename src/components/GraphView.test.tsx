import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { TooltipProvider } from "./ui/tooltip";
import { GraphView } from "./GraphView";
import type { NoteGraphSnapshot } from "@/lib/graph";

const { invoke, focus } = vi.hoisted(() => ({ invoke: vi.fn(), focus: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./graph/GraphCanvas", async () => {
  const React = await import("react");
  return { GraphCanvas: React.forwardRef((_props, ref) => {
    React.useImperativeHandle(ref, () => ({ focus, fit() {}, zoom() {} }));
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
  focus.mockReset();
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
  expect(host.textContent).toContain("2 notes · 1 connection");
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
  expect(host.textContent).toContain("2 notes · 1 connection");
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
  expect(host.textContent).toContain("2 notes · 1 connection");
});

it("loads the first snapshot without waiting for the refresh debounce", async () => {
  await render("/first-load");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(invoke).toHaveBeenCalledWith("get_note_graph");
  expect(host.textContent).toContain("2 notes · 1 connection");
});
