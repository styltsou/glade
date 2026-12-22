/*
 * The safe triangle: the wedge between a pointer and the panel it is heading
 * for. A hover preview stays open while the pointer is inside it, even across
 * the gap between the trigger and the panel, and closes once it leaves.
 */

export type Point = { x: number; y: number };

/** A box in client coordinates, as `getBoundingClientRect` gives it. */
export type Bounds = { left: number; top: number; right: number; bottom: number };

const contains = (box: Bounds, point: Point) =>
  point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;

/**
 * Whether `point` lies on the way from `origin` to any part of `target`: the
 * convex hull of the origin and the box. That is everything a straight path
 * from the origin into the panel can cross, and nothing beyond it, so the
 * pointer is never chased after it has turned away.
 */
export function withinSafeArea(origin: Point, target: Bounds, point: Point): boolean {
  // Already in the panel: only staying in it keeps the preview.
  if (contains(target, origin)) return contains(target, point);
  if (origin.x === point.x && origin.y === point.y) return true;
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  // Clip the ray origin → point against the box (the slab method). It stays in
  // the hull when the box meets the ray at or past the point: the panel is
  // still ahead, along the same line.
  let enter = -Infinity;
  let exit = Infinity;
  for (const [from, delta, min, max] of [
    [origin.x, dx, target.left, target.right],
    [origin.y, dy, target.top, target.bottom],
  ] as const) {
    if (delta === 0) {
      if (from < min || from > max) return false;
      continue;
    }
    const a = (min - from) / delta;
    const b = (max - from) / delta;
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  return enter <= exit && exit >= 1;
}
