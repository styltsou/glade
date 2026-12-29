import { UndirectedGraph } from "graphology";
import type { CameraState } from "sigma/types";
import { isPdfPath } from "@/lib/paths";

export interface GraphNote {
  path: string;
  title: string;
  tags: string[];
}

export interface NoteGraphSnapshot {
  nodes: GraphNote[];
  edges: [string, string][];
  unreadable: number;
  limited: boolean;
}

export interface GraphFilters {
  folder: string;
  tag: string;
  showUnlinked: boolean;
  showPdfs: boolean;
  showLabels: boolean;
}

export interface NoteNode {
  [key: string]: unknown;
  label: string;
  tags: string[];
  x: number;
  y: number;
  size: number;
}

export const DEFAULT_GRAPH_FILTERS: GraphFilters = { folder: "", tag: "", showUnlinked: true, showPdfs: true, showLabels: true };

export interface GraphSession {
  root: string;
  graph: UndirectedGraph<NoteNode>;
  camera?: CameraState;
  bbox?: { x: [number, number]; y: [number, number] };
  filters: GraphFilters;
  laidOut: boolean;
  /** Last snapshot, so reopening the tab draws immediately. */
  snapshot?: NoteGraphSnapshot;
}

// One root per window. Keep positions and the camera when its Graph tab unmounts,
// and release the previous folder's graph when a different root is opened.
let session: GraphSession | undefined;
export function graphSession(root: string): GraphSession {
  if (session?.root !== root) {
    session = { root, graph: new UndirectedGraph<NoteNode>({ allowSelfLoops: false }), filters: { ...DEFAULT_GRAPH_FILTERS }, laidOut: false };
  }
  return session;
}

function initialPosition(path: string, order: number): { x: number; y: number } {
  let hash = 2166136261;
  for (let i = 0; i < path.length; i++) hash = Math.imul(hash ^ path.charCodeAt(i), 16777619);
  const angle = (hash >>> 0) / 4294967296 * Math.PI * 2;
  const radius = Math.sqrt(order + 1) * (0.3 + ((hash >>> 8) % 700) / 1000);
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

/** Reconcile data in place so edits never throw away the layout or camera. */
export function syncNoteGraph(graph: UndirectedGraph<NoteNode>, snapshot: NoteGraphSnapshot): boolean {
  let changed = false;
  const added: string[] = [];
  const paths = new Set(snapshot.nodes.map((n) => n.path));
  for (const path of graph.nodes()) {
    if (!paths.has(path)) { graph.dropNode(path); changed = true; }
  }
  for (const note of snapshot.nodes) {
    if (graph.hasNode(note.path)) {
      graph.mergeNodeAttributes(note.path, { label: note.title, tags: note.tags });
    } else {
      graph.addNode(note.path, { label: note.title, tags: note.tags, size: 3, ...initialPosition(note.path, snapshot.nodes.length) });
      added.push(note.path);
      changed = true;
    }
  }
  const edges = new Set<string>();
  for (const [source, target] of snapshot.edges) {
    if (source === target || !graph.hasNode(source) || !graph.hasNode(target)) continue;
    // Reciprocal links are one visible connection, without arrows or duplicate lines.
    const key = JSON.stringify(source < target ? [source, target] : [target, source]);
    edges.add(key);
    if (!graph.hasEdge(key)) { graph.addUndirectedEdgeWithKey(key, source, target); changed = true; }
  }
  for (const edge of graph.edges()) {
    if (!edges.has(edge)) { graph.dropEdge(edge); changed = true; }
  }
  // Notes added to an arranged graph start beside the notes they link to, so
  // refining the layout moves them a short way instead of across the graph.
  if (added.length && added.length < graph.order) {
    const fresh = new Set(added);
    for (const path of added) {
      let x = 0, y = 0, n = 0;
      graph.forEachNeighbor(path, (neighbor, attrs) => {
        if (!fresh.has(neighbor)) { x += attrs.x; y += attrs.y; n++; }
      });
      if (!n) continue;
      const jitter = initialPosition(path, 0);
      graph.mergeNodeAttributes(path, { x: x / n + jitter.x * 0.5, y: y / n + jitter.y * 0.5 });
    }
  }
  // Radius in screen pixels at the fitted zoom: 4 for an unlinked note, up to 13
  // for hubs, so well-linked notes stand out the way they do in Obsidian.
  graph.updateEachNodeAttributes((path, attrs) => ({ ...attrs, size: 4 + Math.min(9, 2 * Math.sqrt(graph.degree(path))) }), { attributes: ["size"] });
  return changed;
}

export function projectNoteGraph(snapshot: NoteGraphSnapshot, filters: GraphFilters, query: string) {
  const linked = new Set(snapshot.edges.flatMap(([a, b]) => [a, b]));
  const visible = new Set<string>();
  const term = query.trim().toLocaleLowerCase();
  const matches = new Set<string>();
  const results: GraphNote[] = [];
  for (const note of snapshot.nodes) {
    if (filters.folder && !note.path.startsWith(`${filters.folder}/`)) continue;
    if (filters.tag && !note.tags.includes(filters.tag)) continue;
    if (!filters.showPdfs && isPdfPath(note.path)) continue;
    if (!filters.showUnlinked && !linked.has(note.path)) continue;
    visible.add(note.path);
    if (term && (note.path.toLocaleLowerCase().includes(term) || note.title.toLocaleLowerCase().includes(term))) {
      matches.add(note.path);
      if (results.length < 12) results.push(note);
    }
  }
  const connections = new Set<string>();
  for (const [a, b] of snapshot.edges) {
    if (a !== b && visible.has(a) && visible.has(b)) connections.add(JSON.stringify(a < b ? [a, b] : [b, a]));
  }
  return { visible, matches, results, connections: connections.size };
}
