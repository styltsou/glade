import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createRef, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { graphSession, type NoteGraphSnapshot } from "@/lib/graph";
import { GraphCanvas, type GraphControls } from "./GraphCanvas";

type Positions = Map<string, { x: number; y: number }> | null;
const mocks = vi.hoisted(() => ({
  renderers: [] as any[],
  runs: [] as { incremental: boolean; resolve(value: Positions): void; cancel: ReturnType<typeof vi.fn> }[],
  animate: vi.fn(() => () => {}),
  observers: [] as (() => void)[],
}));
vi.mock("motion/react", () => ({ useReducedMotion: () => false }));
// Sigma's layers need WebGL, which jsdom lacks.
vi.mock("@/lib/graphNodeLight", () => ({ litNodeLayers: () => ["fill", "light"] }));
vi.mock("sigma/utils", () => ({ animateNodes: mocks.animate }));
vi.mock("@/lib/graphLayoutRunner", () => ({ runGraphLayout: (_graph: unknown, incremental: boolean) => {
  let resolve!: (value: Positions) => void;
  const result = new Promise<Positions>((r) => { resolve = r; });
  const run = { incremental, resolve, cancel: vi.fn(() => resolve(null)) };
  mocks.runs.push(run);
  return { result, cancel: run.cancel };
} }));
vi.mock("sigma", () => ({ default: class {
  camera = { ratio: 0.5, getState: () => ({ x: 0.4, y: 0.6, ratio: 0.5, angle: 0 }), setState: vi.fn(), animate: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn() };
  options: any; handlers: Record<string, (...args: any[]) => void> = {};
  constructor(_graph: unknown, _host: unknown, options: unknown) { this.options = options; mocks.renderers.push(this); }
  on(name: string, handler: (...args: any[]) => void) { this.handlers[name] = handler; }
  refresh = vi.fn();
  kill = vi.fn();
  getCamera() { return this.camera; }
  getCustomBBox() { return { x: [-1, 1], y: [-2, 2] }; }
  setCustomBBox = vi.fn();
  graphToViewport() { return { x: 140, y: 220 }; }
  viewportToFramedGraph() { return { x: 0.2, y: 0.7 }; }
} }));

const data: NoteGraphSnapshot = { nodes: [
  { path: "a.md", title: "A", tags: [] }, { path: "b.md", title: "B", tags: [] },
], edges: [["a.md", "b.md"]], unreadable: 0, limited: false };
const laidOut = new Map([["a.md", { x: -5, y: 0 }], ["b.md", { x: 5, y: 0 }]]);
let host: HTMLDivElement;
let root: Root;
let session: ReturnType<typeof graphSession>;
let serial = 0;
let controls: RefObject<GraphControls>;
const render = (snapshot = data) => act(() => root.render(<GraphCanvas ref={controls} session={session} snapshot={snapshot} visible={new Set(snapshot.nodes.map((n) => n.path))} matches={new Set()} searching={false} showLabels />));
const finish = (index: number, positions: Positions = laidOut) => act(async () => { mocks.runs[index].resolve(positions); });

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.observers.length = 0;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { mocks.observers.push(callback); }
    observe() {} disconnect() {}
  });
  mocks.renderers.length = 0; mocks.runs.length = 0; mocks.animate.mockClear();
  session = graphSession(`/canvas-test-${serial++}`);
  controls = createRef<GraphControls>();
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount()); host.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("draws nothing until the layout is computed, then shows it already arranged", async () => {
  render();
  expect(host.textContent).toContain("Arranging notes");
  expect(mocks.renderers).toHaveLength(0);
  await finish(0);
  expect(host.textContent).not.toContain("Arranging notes");
  expect(mocks.renderers).toHaveLength(1);
  expect(session.graph.getNodeAttributes("b.md")).toMatchObject({ x: 5, y: 0 });
  expect(mocks.renderers[0].setCustomBBox).toHaveBeenCalledWith(session.bbox);
  expect(mocks.animate).not.toHaveBeenCalled();
});

it("keeps a running layout when refreshed data has the same connections", async () => {
  render();
  render({ ...data, nodes: data.nodes.map((n) => ({ ...n, title: `${n.title} edited` })) });
  render({ ...data });
  expect(mocks.runs).toHaveLength(1);
  expect(mocks.runs[0].cancel).not.toHaveBeenCalled();
  await finish(0);
  expect(session.laidOut).toBe(true);
});

it("refines the settled layout in place for topology changes, without a new renderer", async () => {
  render(); await finish(0);
  render({ ...data, nodes: [...data.nodes, { path: "c.md", title: "C", tags: [] }], edges: [...data.edges, ["a.md", "c.md"]] });
  expect(mocks.runs).toHaveLength(2);
  expect(mocks.runs[1].incremental).toBe(true);
  // The new note starts next to the note it links to.
  expect(Math.abs(session.graph.getNodeAttribute("c.md", "x") + 5)).toBeLessThan(1);
  await finish(1, new Map([...laidOut, ["c.md", { x: -6, y: 3 }]]));
  expect(mocks.animate).toHaveBeenCalledOnce();
  expect(mocks.renderers).toHaveLength(1);
  expect(host.textContent).not.toContain("Arranging notes");
});

it("redraws in the same frame when the pane resizes", async () => {
  render(); await finish(0);
  Object.defineProperty(host.firstElementChild, "offsetWidth", { value: 400 });
  Object.defineProperty(host.firstElementChild, "offsetHeight", { value: 300 });
  mocks.renderers[0].refresh.mockClear();
  mocks.observers[mocks.observers.length - 1]();
  expect(mocks.renderers[0].refresh).toHaveBeenCalledWith({ partialGraph: { nodes: [], edges: [] }, skipIndexation: true });
});

it("centers a search result in the camera instead of zooming around its old screen position", async () => {
  render(); await finish(0);
  act(() => controls.current!.focus("b.md"));
  expect(mocks.renderers[0].camera.setState).toHaveBeenLastCalledWith({ x: 0.2, y: 0.7, ratio: 0.25 });
});

it("cancels the layout and releases the renderer on unmount, retaining the camera and bounds", async () => {
  render(); await finish(0);
  render({ ...data, edges: [] });
  const renderer = mocks.renderers[0];
  act(() => root.render(null));
  expect(mocks.runs[1].cancel).toHaveBeenCalled();
  expect(renderer.kill).toHaveBeenCalledOnce();
  expect(session.camera).toEqual({ x: 0.4, y: 0.6, ratio: 0.5, angle: 0 });
  expect(session.bbox).toEqual({ x: [-1, 1], y: [-2, 2] });
});


it("shades nodes with the rich icons only, and keeps the camera when that changes", async () => {
  useStore.setState({ iconStyle: "rich" });
  render(); await finish(0);
  expect(mocks.renderers[0].options.primitives).toEqual({ nodes: { layers: ["fill", "light"] } });
  act(() => useStore.setState({ iconStyle: "minimal" }));
  expect(mocks.renderers).toHaveLength(2);
  expect(mocks.renderers[1].options.primitives).toBeUndefined();
  expect(mocks.renderers[1].camera.setState).toHaveBeenCalledWith({ x: 0.4, y: 0.6, ratio: 0.5, angle: 0 });
  act(() => useStore.setState({ iconStyle: "rich" }));
});

it("highlights only node shapes without changing node size", async () => {
  render(); await finish(0);
  const renderer = mocks.renderers[0];
  expect(renderer.options.settings.nodeLabelEvents).toEqual({ click: "separate" });
  expect(renderer.handlers.clickNodeLabel).toBeDefined();
  expect(renderer.handlers.enterNodeLabel).toBeUndefined();
  act(() => renderer.handlers.enterNode({ node: "a.md" }));
  expect(renderer.options.nodeReducer("a.md", session.graph.getNodeAttributes("a.md")).size).toBeUndefined();
});
