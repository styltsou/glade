import { describe, expect, it } from "vitest";
import { withinSafeArea } from "./safeArea";

const panel = { left: 100, top: 100, right: 300, bottom: 400 };
const from = (origin: { x: number; y: number }, point: { x: number; y: number }) =>
  withinSafeArea(origin, panel, point);

describe("withinSafeArea", () => {
  it("holds everywhere between the pointer and the panel", () => {
    const origin = { x: 150, y: 50 };
    expect(from(origin, { x: 150, y: 90 })).toBe(true);
    expect(from(origin, { x: 150, y: 200 })).toBe(true);
    expect(from(origin, { x: 120, y: 120 })).toBe(true);
  });

  it("holds for the whole panel width, not just the near edge", () => {
    expect(from({ x: 50, y: 200 }, { x: 290, y: 350 })).toBe(true);
    expect(from({ x: 150, y: 50 }, { x: 299, y: 390 })).toBe(true);
  });

  it("lets go once the pointer is past the panel", () => {
    expect(from({ x: 150, y: 50 }, { x: 150, y: 450 })).toBe(false);
    expect(from({ x: 50, y: 200 }, { x: 350, y: 200 })).toBe(false);
  });

  it("lets go as soon as the pointer turns away", () => {
    const origin = { x: 150, y: 50 };
    expect(from(origin, { x: 50, y: 20 })).toBe(false);
    expect(from(origin, { x: 400, y: 20 })).toBe(false);
    expect(from({ x: 50, y: 200 }, { x: 10, y: 100 })).toBe(false);
  });

  it("only keeps the panel itself when the pointer starts inside it", () => {
    expect(from({ x: 200, y: 200 }, { x: 250, y: 300 })).toBe(true);
    expect(from({ x: 200, y: 200 }, { x: 50, y: 200 })).toBe(false);
  });

  it("holds a still pointer", () => {
    expect(from({ x: 5, y: 5 }, { x: 5, y: 5 })).toBe(true);
  });
});
