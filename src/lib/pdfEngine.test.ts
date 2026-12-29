import { expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@embedpdf/engine", () => ({ localEngine: () => engine }));

import { drawFirstPage, drawPageAreas, pageRect } from "@/lib/pdfEngine";

const size = { width: 600, height: 800 };

it("measures an area from the top left of the page before it was turned", () => {
  const area = { left: 100, right: 300, bottom: 500, top: 700 };
  expect(pageRect(area, size, 0)).toEqual({ x: 100, y: 100, width: 200, height: 200 });
  expect(pageRect(area, size, 180)).toEqual({ x: 300, y: 500, width: 200, height: 200 });
  // Shown turned, the page is 800 wide and 600 high.
  const wide = { left: 100, right: 300, bottom: 400, top: 550 };
  expect(pageRect(wide, size, 90)).toEqual({ x: 50, y: 500, width: 150, height: 200 });
  expect(pageRect(wide, size, 270)).toEqual({ x: 400, y: 100, width: 150, height: 200 });
});

it("keeps an area on its page", () => {
  expect(pageRect({ left: -5, right: 700, bottom: -9, top: 900 }, size, 0)).toEqual({ x: 0, y: 0, width: 600, height: 800 });
});

it("draws what it can, and closes the document", async () => {
  const close = vi.fn(async () => {});
  const image = vi.fn(async () => ({ blob: async () => new Blob(["png"]) }));
  engine.open.mockResolvedValue({
    pages: { list: async () => ({ pages: [{ ref: "p1", size, rotation: 0 }] }) },
    page: () => ({ render: { image } }),
    close,
  });
  const area = { left: 0, right: 10, bottom: 0, top: 10 };
  const pictures = await drawPageAreas(new Uint8Array([1]), [{ page: 9, ...area }, { page: 1, ...area }]);
  expect(pictures[0]).toBeNull();
  expect(pictures[1]).toBeInstanceOf(Blob);
  expect(close).toHaveBeenCalledOnce();
});

it("draws the top of a first page as it is shown turned, and closes the document", async () => {
  const close = vi.fn(async () => {});
  const image = vi.fn(async (_options: unknown) => ({ blob: async () => new Blob(["png"]) }));
  engine.open.mockResolvedValue({
    pages: { list: async () => ({ pages: [{ ref: "p1", size, rotation: 90 }] }) },
    page: () => ({ render: { image } }),
    close,
  });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) => done(new Blob(["jpeg"], { type })));
  expect((await drawFirstPage(new Uint8Array([1]))).type).toBe("image/jpeg");
  vi.unstubAllGlobals();
  // Shown 800 wide: 600 of it from the top, which is the unturned page's left.
  expect(image.mock.calls[0][0]).toMatchObject({ target: { rect: { x: 0, y: 0, width: 600, height: 800 } }, viewport: { scale: 0.8 }, rotation: 90 });
  expect(close).toHaveBeenCalledOnce();
});
