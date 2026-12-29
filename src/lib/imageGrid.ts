import type { Node as PMNode } from "@tiptap/pm/model";
import { embedOf } from "./embeds";

/** An image's own size in pixels. */
export interface ImageSize {
  width: number;
  height: number;
}

/** Space between the images of a grid. */
const GAP = 8;
/** The tallest a row gets, however few images it has. */
const TALLEST = 420;
/** Rows are cut so that they come out near this height in a column of this width. */
const IDEAL = 190;
const COLUMN = 720;
/** Badges and icons stay a line of small images. */
const SMALLEST = 100;

/**
 * Whether a paragraph holds images and nothing else, none of them linked or
 * sized by hand. With two or more it is a grid.
 */
export function isPictureParagraph(node: PMNode | null | undefined): boolean {
  if (node?.type.name !== "paragraph") return false;
  let images = 0;
  let other = false;
  node.forEach((child) => {
    if (child.type.name === "image" && child.marks.length === 0 && !child.attrs.width && !child.attrs.height && !embedOf(child.attrs.src)?.size) images++;
    else if (!child.isText || child.text!.trim() !== "") other = true;
  });
  return images > 0 && !other;
}

export function imageCount(node: PMNode): number {
  let count = 0;
  node.forEach((child) => {
    if (child.type.name === "image") count++;
  });
  return count;
}

/** Cuts images, by their width over height, into rows: how many go in each, in order. */
export function gridRows(ratios: number[]): number[] {
  const cost = (row: number[]) => {
    const height = Math.min(TALLEST, (COLUMN - GAP * (row.length - 1)) / row.reduce((sum, r) => sum + r, 0));
    return ((height - IDEAL) / IDEAL) ** 2;
  };
  // best[i]: the cheapest way to lay out the first i images.
  const best: { cost: number; rows: number[] }[] = [{ cost: 0, rows: [] }];
  for (let end = 1; end <= ratios.length; end++) {
    for (let start = Math.max(0, end - 8); start < end; start++) {
      const total = best[start].cost + cost(ratios.slice(start, end));
      if (!best[end] || total < best[end].cost) best[end] = { cost: total, rows: [...best[start].rows, end - start] };
    }
  }
  return best[ratios.length].rows;
}

/**
 * The style of each image in a grid. The images of a row share one height and
 * fill the width together, but none is drawn larger than it is. Null for
 * images too small for a grid.
 */
export function gridStyles(sizes: ImageSize[]): string[] | null {
  if (sizes.length < 2 || sizes.some((s) => !(s.width > 0) || s.height < SMALLEST)) return null;
  const ratios = sizes.map((s) => s.width / s.height);
  const styles: string[] = [];
  gridRows(ratios).forEach((count, row) => {
    const first = styles.length;
    const own = ratios.slice(first, first + count);
    const sum = own.reduce((total, ratio) => total + ratio, 0);
    const gaps = GAP * (count - 1) + 1;
    const widths = own.map((ratio, i) => {
      const most = Math.min(TALLEST * ratio, sizes[first + i].width);
      return `min((100% - ${gaps}px) * ${(ratio / sum).toFixed(5)}, ${Math.round(most)}px)`;
    });
    widths.forEach((width, i) => {
      // The last one takes up the rest of the line, so the next row starts on its own.
      const right = i < count - 1 ? `${GAP}px` : `calc(100% - ${gaps}px - (${widths.join(" + ")}))`;
      styles.push(`width: ${width}; margin-right: ${right};${row > 0 ? ` margin-top: ${GAP}px;` : ""}`);
    });
  });
  return styles;
}
