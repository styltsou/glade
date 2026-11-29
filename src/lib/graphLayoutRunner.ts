import type { UndirectedGraph } from "graphology";
import type { NoteNode } from "@/lib/graph";
import { computeLayout, type LayoutJob } from "@/lib/graphLayout";

export interface LayoutRun {
  /** Resolves with target positions keyed by note path, or null when cancelled. */
  result: Promise<Map<string, { x: number; y: number }> | null>;
  cancel(): void;
}

/** Lays out the current graph off the main thread. Positions are not applied. */
export function runGraphLayout(graph: UndirectedGraph<NoteNode>, incremental: boolean): LayoutRun {
  const paths = graph.nodes();
  const index = new Map(paths.map((path, i) => [path, i]));
  const positions = new Float32Array(paths.length * 2);
  paths.forEach((path, i) => {
    const { x, y } = graph.getNodeAttributes(path);
    positions[i * 2] = x; positions[i * 2 + 1] = y;
  });
  const edges = new Uint32Array(graph.size * 2);
  let e = 0;
  graph.forEachEdge((_edge, _attrs, source, target) => {
    edges[e++] = index.get(source)!; edges[e++] = index.get(target)!;
  });
  const job: LayoutJob = { positions, edges, incremental };
  const collect = (out: Float32Array) => new Map(paths.map((path, i) => [path, { x: out[i * 2], y: out[i * 2 + 1] }]));

  let worker: Worker | null = null;
  let settle!: (value: Map<string, { x: number; y: number }> | null) => void;
  const result = new Promise<Map<string, { x: number; y: number }> | null>((resolve) => { settle = resolve; });
  let finished = false;
  const finish = (value: Map<string, { x: number; y: number }> | null) => {
    if (finished) return;
    finished = true;
    worker?.terminate();
    settle(value);
  };
  try {
    worker = new Worker(new URL("./graphLayout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<Float32Array>) => finish(collect(event.data));
    worker.onerror = () => { worker?.terminate(); worker = null; finish(collect(computeLayout(job))); };
    // Not transferred: the main-thread fallback may still need the job.
    worker.postMessage(job);
  } catch {
    // No worker support: compute once on the main thread after this frame.
    setTimeout(() => { if (!finished) finish(collect(computeLayout(job))); }, 0);
  }
  return { result, cancel: () => finish(null) };
}
