import iterate from "graphology-layout-forceatlas2/iterate.js";

// ForceAtlas2's flat matrix layout (see graphology-layout-forceatlas2/helpers.js).
const PPN = 10;
const PPE = 3;

export interface LayoutJob {
  /** x, y per node. */
  positions: Float32Array;
  /** Node index pairs. */
  edges: Uint32Array;
  /** Refining an existing layout after a topology change, rather than starting over. */
  incremental: boolean;
}

export function layoutSettings(order: number) {
  return {
    linLogMode: false,
    outboundAttractionDistribution: false,
    adjustSizes: false,
    edgeWeightInfluence: 1,
    scalingRatio: 2,
    // Gravity proportional to distance keeps unlinked notes and small islands
    // close to the main cluster instead of pushing them to a distant ring.
    strongGravityMode: true,
    gravity: 0.6,
    slowDown: 1 + Math.log(Math.max(order, 1)),
    barnesHutOptimize: order > 250,
    barnesHutTheta: order > 2000 ? 1 : 0.7,
  };
}

/**
 * Runs the layout to rest without drawing intermediate frames, so the graph
 * appears arranged instead of visibly settling. Bounded by time and iterations.
 */
export function computeLayout(job: LayoutJob, now: () => number = () => performance.now()): Float32Array {
  const order = job.positions.length / 2;
  const out = new Float32Array(job.positions);
  if (order < 2) return out;
  const nodes = new Float32Array(order * PPN);
  for (let i = 0; i < order; i++) {
    const j = i * PPN;
    nodes[j] = job.positions[i * 2];
    nodes[j + 1] = job.positions[i * 2 + 1];
    nodes[j + 6] = 1; // mass, incremented to degree + 1 below
    nodes[j + 7] = 1; // convergence
    nodes[j + 8] = 1; // size
  }
  const edgeCount = job.edges.length / 2;
  const edges = new Float32Array(edgeCount * PPE);
  for (let e = 0; e < edgeCount; e++) {
    const s = job.edges[e * 2] * PPN, t = job.edges[e * 2 + 1] * PPN;
    nodes[s + 6] += 1;
    nodes[t + 6] += 1;
    edges[e * PPE] = s;
    edges[e * PPE + 1] = t;
    edges[e * PPE + 2] = 1;
  }
  const settings = layoutSettings(order);
  const budget = job.incremental ? 300 : 1000;
  // Larger graphs get fewer, more expensive steps; past this the picture barely changes.
  const maxIterations = job.incremental ? 150 : order < 200 ? 600 : order < 1000 ? 300 : order < 5000 ? 180 : 100;
  const minIterations = job.incremental ? 20 : 60;
  const started = now();
  const previous = new Float32Array(order * 2);
  for (let i = 0; i < maxIterations; i++) {
    if (i % 10 === 0) {
      for (let n = 0; n < order; n++) { previous[n * 2] = nodes[n * PPN]; previous[n * 2 + 1] = nodes[n * PPN + 1]; }
    }
    iterate(settings, nodes, edges);
    if (i % 10 !== 9) continue;
    if (i >= minIterations && now() - started > budget) break;
    // Stop once nodes barely move relative to the drawing's size.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, moved = 0;
    for (let n = 0; n < order; n++) {
      const x = nodes[n * PPN], y = nodes[n * PPN + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      moved += Math.hypot(x - previous[n * 2], y - previous[n * 2 + 1]);
    }
    const extent = Math.max(maxX - minX, maxY - minY, 1e-6);
    if (i >= minIterations && moved / order / extent < 0.0015) break;
  }
  for (let n = 0; n < order; n++) {
    const x = nodes[n * PPN], y = nodes[n * PPN + 1];
    out[n * 2] = Number.isFinite(x) ? x : job.positions[n * 2];
    out[n * 2 + 1] = Number.isFinite(y) ? y : job.positions[n * 2 + 1];
  }
  return out;
}
