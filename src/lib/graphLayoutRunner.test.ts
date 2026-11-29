import { afterEach, expect, it, vi } from "vitest";
import { UndirectedGraph } from "graphology";
import type { NoteNode } from "./graph";
import { runGraphLayout } from "./graphLayoutRunner";

function chain(n: number) {
  const graph = new UndirectedGraph<NoteNode>();
  for (let i = 0; i < n; i++) graph.addNode(`n${i}.md`, { label: `N${i}`, tags: [], x: Math.cos(i) * 3, y: Math.sin(i) * 3, size: 4 });
  for (let i = 1; i < n; i++) graph.addEdge(`n${i - 1}.md`, `n${i}.md`);
  return graph;
}

afterEach(() => vi.unstubAllGlobals());

it("falls back to the main thread without workers and returns positions by note path", async () => {
  vi.stubGlobal("Worker", undefined);
  const graph = chain(6);
  const before = graph.getNodeAttributes("n0.md").x;
  const positions = await runGraphLayout(graph, false).result;
  expect([...positions!.keys()]).toEqual(graph.nodes());
  for (const p of positions!.values()) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  // Positions are returned for the caller to apply or animate; the graph is untouched.
  expect(graph.getNodeAttributes("n0.md").x).toBe(before);
});

it("resolves null when cancelled and terminates its worker", async () => {
  const terminate = vi.fn(), posted: unknown[] = [];
  vi.stubGlobal("Worker", class { onmessage = null; onerror = null; postMessage(job: unknown) { posted.push(job); } terminate = terminate; });
  const run = runGraphLayout(chain(3), true);
  expect(posted[0]).toMatchObject({ incremental: true });
  run.cancel();
  expect(await run.result).toBeNull();
  expect(terminate).toHaveBeenCalledOnce();
});

it("uses the worker's positions, and computes locally if the worker fails to load", async () => {
  let worker: any;
  vi.stubGlobal("Worker", class { onmessage: any = null; onerror: any = null; postMessage() {} terminate() {} constructor() { worker = this; } });
  const graph = chain(2);
  const run = runGraphLayout(graph, false);
  worker.onmessage({ data: new Float32Array([1, 2, 3, 4]) });
  expect(await run.result).toEqual(new Map([["n0.md", { x: 1, y: 2 }], ["n1.md", { x: 3, y: 4 }]]));
  const failing = runGraphLayout(graph, false);
  worker.onerror(new Event("error"));
  expect((await failing.result)!.size).toBe(2);
});
