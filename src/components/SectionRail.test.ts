import { expect, it } from "vitest";
import { markScale, tabClipRight } from "./SectionRail";

const sections = (levels: number[]) => levels.map((level, index) => ({ id: `${index}`, label: `${index}`, level }));

it("draws marks at half length at rest, shorter away from the hovered one", () => {
  expect(markScale(3, null)).toBe(0.5);
  expect([3, 4, 5, 6].map((index) => markScale(index, 3))).toEqual([1, 0.72, 0.48, 0.3]);
});

it("clips the glass tab to the longest mark drawn, so its padding is even", () => {
  // H2-length marks at rest: 8px drawn in a 24px column, so 16px clipped.
  expect(tabClipRight(sections([2, 3, 2]), null)).toBe(16);
  // A hovered H2 mark at full length: 16px drawn, 8px clipped.
  expect(tabClipRight(sections([2, 3, 2]), 0)).toBe(8);
  // A hovered H1 mark (20px) leaves 4px.
  expect(tabClipRight(sections([1, 2]), 0)).toBe(4);
});
