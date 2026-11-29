import { expect, it } from "vitest";
import { computeLayout } from "./graphLayout";

function seeded(order: number) {
  const positions = new Float32Array(order * 2);
  for (let i = 0; i < order; i++) {
    const angle = i * 2.399963, radius = Math.sqrt(order) * (0.3 + ((i * 7919) % 100) / 140);
    positions[i * 2] = Math.cos(angle) * radius;
    positions[i * 2 + 1] = Math.sin(angle) * radius;
  }
  return positions;
}

it("keeps unlinked notes beside the linked cluster instead of on a distant ring", () => {
  // 60 notes in five hubs, plus 10 unlinked notes.
  const edges: number[] = [];
  for (let i = 0; i < 60; i++) if (i % 12) edges.push(i, Math.floor(i / 12) * 12);
  for (let h = 12; h < 60; h += 12) edges.push(h, h - 12);
  const out = computeLayout({ positions: seeded(70), edges: new Uint32Array(edges), incremental: false });
  expect([...out].every(Number.isFinite)).toBe(true);
  let cx = 0, cy = 0;
  for (let i = 0; i < 60; i++) { cx += out[i * 2]; cy += out[i * 2 + 1]; }
  cx /= 60; cy /= 60;
  const distance = (i: number) => Math.hypot(out[i * 2] - cx, out[i * 2 + 1] - cy);
  const linkedRadius = Math.max(...Array.from({ length: 60 }, (_, i) => distance(i)));
  const farthestOrphan = Math.max(...Array.from({ length: 10 }, (_, i) => distance(60 + i)));
  expect(farthestOrphan).toBeLessThan(linkedRadius * 1.5);
});

it("returns single notes unchanged", () => {
  const positions = new Float32Array([3, 4]);
  expect([...computeLayout({ positions, edges: new Uint32Array(), incremental: false })]).toEqual([3, 4]);
});
