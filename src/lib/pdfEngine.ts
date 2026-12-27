import { localEngine, type LocalEngine } from "@embedpdf/engine";

/**
 * One PDFium engine (wasm in a worker) for every viewer, kept for the app's
 * life. Each viewer borrows it, so opening a PDF, or coming back to one after
 * a tab switch, doesn't spawn a worker and compile the wasm again. Created on
 * first use; it allocates nothing until `warmup()` or the first open.
 */
let sharedEngine: LocalEngine | null = null;
export const pdfEngine = () => (sharedEngine ??= localEngine());

/** An area of a page as shown, in points from its left and bottom edges. */
export interface PageArea {
  /** From 1. */
  page: number;
  left: number;
  bottom: number;
  right: number;
  top: number;
}

/**
 * The area in the engine's page space: from the unturned page's top left,
 * y down. `size` is the unturned page's, `rotation` how far it is shown turned.
 */
export function pageRect(area: Omit<PageArea, "page">, size: { width: number; height: number }, rotation: number) {
  const turned = rotation % 180 !== 0;
  const [width, height] = turned ? [size.height, size.width] : [size.width, size.height];
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  const x0 = clamp(area.left, width);
  const x1 = clamp(area.right, width);
  const y0 = height - clamp(area.top, height);
  const y1 = height - clamp(area.bottom, height);
  const [w, h] = [x1 - x0, y1 - y0];
  switch (rotation) {
    case 90: return { x: y0, y: width - x1, width: h, height: w };
    case 180: return { x: width - x1, y: height - y1, width: w, height: h };
    case 270: return { x: height - y1, y: x0, width: h, height: w };
    default: return { x: x0, y: y0, width: w, height: h };
  }
}

/** Twice a page's own size: sharp at the width of a note. */
const SCALE = 2;
let opens = 0;

/** Pictures of page areas, in order; null for one that couldn't be drawn. */
export async function drawPageAreas(bytes: Uint8Array, areas: PageArea[]): Promise<(Blob | null)[]> {
  // The engine refuses a second document under an id that is open.
  const document = await pdfEngine().open({ kind: "bytes", id: `page-areas#${++opens}`, bytes });
  try {
    const { pages } = await document.pages.list();
    const pictures: (Blob | null)[] = [];
    for (const area of areas) {
      const page = pages[area.page - 1];
      try {
        if (!page) throw new Error("No such page");
        const image = await document.page(page.ref).render.image({
          target: { kind: "rect", rect: pageRect(area, page.size, page.rotation) },
          viewport: { kind: "scale", scale: SCALE },
          rotation: page.rotation,
          // The page as printed: no frames around its links, no comments.
          includeAnnotations: false,
          format: "png",
        });
        pictures.push(await image.blob());
      } catch {
        pictures.push(null);
      }
    }
    return pictures;
  } finally {
    void Promise.resolve(document.close()).catch(() => {});
  }
}
