import { describe, expect, it } from "vitest";
import { keyboardStep, type Box } from "./keyboardMove";

const box = (left: number, top: number, width = 280, height = 40): Box => ({ left, top, width, height });
// Three columns: two cards, one card, none.
const boxes: [string, Box][] = [
  ["c:0", box(0, 0, 288, 160)],
  ["c:1", box(300, 0, 288, 112)],
  ["c:2", box(600, 0, 288, 80)],
  ["k:0:0", box(4, 40)],
  ["k:0:1", box(4, 88)],
  ["k:1:0", box(304, 40)],
];
const step = (key: string, active: string, at: Box) => keyboardStep(key, active, at, boxes)?.id;

describe("arrow keys on a carried card", () => {
  it("go up and down its column", () => {
    expect(step("ArrowDown", "k:0:0", box(4, 40))).toBe("k:0:1");
    expect(step("ArrowUp", "k:0:0", box(4, 88))).toBe("k:0:0");
    expect(step("ArrowUp", "k:0:0", box(4, 40))).toBeUndefined();
    expect(step("ArrowDown", "k:0:1", box(4, 88))).toBeUndefined();
  });

  it("go to the next column, not to another place in this one", () => {
    expect(step("ArrowRight", "k:0:0", box(4, 40))).toBe("k:1:0");
    expect(step("ArrowLeft", "k:1:0", box(304, 40))).toBe("k:0:0");
    expect(step("ArrowLeft", "k:0:1", box(4, 88))).toBeUndefined();
  });

  it("go to the end of a column that is shorter or empty", () => {
    expect(keyboardStep("ArrowRight", "k:0:1", box(4, 88), boxes)).toEqual({ id: "c:1", x: 304, y: 88 });
    expect(keyboardStep("ArrowRight", "k:1:0", box(304, 40), boxes)).toEqual({ id: "c:2", x: 608, y: 40 });
  });
});

describe("arrow keys on a carried column", () => {
  it("go one column sideways", () => {
    expect(step("ArrowRight", "c:0", box(0, 0, 100))).toBe("c:1");
    expect(step("ArrowLeft", "c:0", box(600, 0, 100))).toBe("c:1");
    expect(step("ArrowLeft", "c:0", box(0, 0, 100))).toBeUndefined();
    expect(step("ArrowDown", "c:0", box(0, 0, 100))).toBeUndefined();
  });
});
