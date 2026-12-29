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

/** How a first page is drawn: this many pixels wide, and this much of its width in height. */
const COVER_WIDTH = 640;
const COVER_SHAPE = 0.75;

/** A raw picture as a JPEG. For a scanned page it is quicker to make than the engine's PNG, and smaller. */
async function toJpeg(raw: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(raw);
  const canvas = Object.assign(window.document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("No picture"))), "image/jpeg", 0.85));
}

/** A picture of the top of a PDF's first page, as wide as the page. */
export async function drawFirstPage(bytes: Uint8Array): Promise<Blob> {
  const document = await pdfEngine().open({ kind: "bytes", id: `first-page#${++opens}`, bytes });
  try {
    const page = (await document.pages.list()).pages[0];
    const { size, rotation } = page;
    const [width, height] = rotation % 180 !== 0 ? [size.height, size.width] : [size.width, size.height];
    const area = { left: 0, right: width, top: height, bottom: height - width * COVER_SHAPE };
    const image = await document.page(page.ref).render.image({
      target: { kind: "rect", rect: pageRect(area, size, rotation) },
      viewport: { kind: "scale", scale: COVER_WIDTH / width },
      rotation,
      includeAnnotations: false,
      format: "bmp",
    });
    return await toJpeg(await image.blob());
  } finally {
    void Promise.resolve(document.close()).catch(() => {});
  }
}
