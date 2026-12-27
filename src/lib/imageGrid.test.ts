import { expect, it } from "vitest";
import { gridRows, gridStyles } from "@/lib/imageGrid";

const photo = { width: 1500, height: 1000 };

it("cuts images into rows of a similar height", () => {
  const rows = (n: number, ratio: number) => gridRows(Array(n).fill(ratio));
  expect(rows(2, 1.5)).toEqual([2]);
  expect(rows(3, 1.5)).toEqual([3]);
  expect(rows(4, 1.5)).toEqual([2, 2]);
  expect(rows(6, 1.5)).toEqual([3, 3]);
  // Very wide ones go under each other, tall ones fit in one row.
  expect(rows(2, 5)).toEqual([1, 1]);
  expect(rows(4, 0.6)).toEqual([4]);
  expect(gridRows(Array(40).fill(1.2)).reduce((sum, count) => sum + count, 0)).toBe(40);
});

it("gives the images of a row widths by their shape, never above their own size", () => {
  const styles = gridStyles([photo, { width: 300, height: 400 }])!;
  expect(styles[0]).toContain("* 0.66667");
  expect(styles[0]).toContain("margin-right: 8px");
  expect(styles[1]).toContain("* 0.33333, 300px)");
  expect(styles[1]).toContain("margin-right: calc(100% - 9px - (");
});

it("leaves badges, icons and a single image as they are", () => {
  expect(gridStyles([{ width: 90, height: 20 }, { width: 120, height: 20 }])).toBeNull();
  expect(gridStyles([photo, { width: 32, height: 32 }])).toBeNull();
  expect(gridStyles([photo])).toBeNull();
});
