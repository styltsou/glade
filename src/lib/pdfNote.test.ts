import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ loading: vi.fn(() => "t"), success: vi.fn(), warning: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
const drawPageAreas = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pdfEngine", () => ({ drawPageAreas }));

import * as T from "@/lib/tabs";
import { createNoteFromPdf, pageRanges, placePictures } from "@/lib/pdfNote";
import { useStore } from "@/store";

const initial = useStore.getState();
const table = (n: number, page: number) => ({
  token: `glade-pdf-picture-${n}`, page, left: 1, bottom: 2, right: 3, top: 4, alt: `Table ${n} [a]`, markdown: "|a|\n|---|\n|1|",
});
let text: unknown;
let saved: string[];

beforeEach(() => {
  useStore.setState(initial, true);
  useStore.setState({ target: { kind: "folder", path: "/notes" } } as never);
  for (const mock of Object.values(toast)) mock.mockClear();
  drawPageAreas.mockReset();
  saved = [];
  text = { kind: "text", markdown: "# Paper\n\nglade-pdf-picture-1\n\nEnd", pictures: [table(1, 6)], unreadablePages: [] };
  invoke.mockReset().mockImplementation(async (command: string, args: any) => {
    switch (command) {
      case "convert_pdf": return text;
      case "read_pdf": return new ArrayBuffer(4);
      case "save_pasted_image": return `Paper%20${invoke.mock.calls.filter(([c]) => c === "save_pasted_image").length}.png`;
      case "create_pdf_note":
        saved.push(args.content);
        return { id: "papers/Paper.md", path: "papers/Paper.md", title: "Paper", body: args.content, preview: "", tags: [], properties: [], created: null, updated: null };
      default: return [];
    }
  });
});

const shown = () => useStore.getState().tabsState.groups.map((_, index) => T.activeTab({ ...useStore.getState().tabsState, focused: index }).path);

describe("a note from a PDF", () => {
  it("opens beside the PDF with its lost table as a picture", async () => {
    drawPageAreas.mockResolvedValue([new Blob(["png"])]);
    await useStore.getState().openNote("papers/Paper.pdf");
    await createNoteFromPdf("papers/Paper.pdf");
    expect(saved).toEqual(["# Paper\n\n![Table 1 \\[a\\]](Paper%201.png)\n\nEnd"]);
    expect(invoke.mock.calls.find(([c]) => c === "save_pasted_image")![2].headers["x-note"]).toBe("papers%2FPaper.md");
    expect(shown()).toEqual(["papers/Paper.pdf", "papers/Paper.md"]);
    expect(toast.success).toHaveBeenCalledWith("Note created", { id: "t", description: "Paper.md" });
  });

  it("opens in a tab when the PDF isn't on screen", async () => {
    drawPageAreas.mockResolvedValue([null]);
    await useStore.getState().openNote("other.md");
    await createNoteFromPdf("papers/Paper.pdf");
    expect(useStore.getState().tabsState.groups).toHaveLength(1);
    expect(shown()).toEqual(["papers/Paper.md"]);
  });

  it("keeps the table's text, with a warning, when it can't be drawn", async () => {
    drawPageAreas.mockRejectedValue(new Error("no wasm"));
    await createNoteFromPdf("papers/Paper.pdf");
    expect(saved[0]).toContain("|a|\n|---|\n|1|\n\n> Check this table against page 6 of the PDF");
    expect(saved[0]).not.toContain("glade-pdf-picture");
  });

  it("says where a figure is that can't be drawn", async () => {
    text = { kind: "text", markdown: "# Paper\n\nglade-pdf-picture-1\n\nFigure 1. Setup", pictures: [{ ...table(1, 6), markdown: "" }], unreadablePages: [] };
    drawPageAreas.mockResolvedValue([null]);
    await createNoteFromPdf("papers/Paper.pdf");
    expect(saved).toEqual(["# Paper\n\n> A figure is missing here: see page 6 of the PDF.\n\nFigure 1. Setup"]);
  });

  it("creates nothing from a scanned or locked PDF and says why", async () => {
    text = { kind: "scanned" };
    await createNoteFromPdf("papers/Paper.pdf");
    expect(toast.error).toHaveBeenLastCalledWith("This PDF has no text to copy", expect.objectContaining({ id: "t" }));
    text = { kind: "locked" };
    await createNoteFromPdf("papers/Paper.pdf");
    expect(toast.error).toHaveBeenLastCalledWith("This PDF is locked", expect.objectContaining({ id: "t" }));
    expect(saved).toEqual([]);
  });

  it("names the pages it had to leave out", async () => {
    text = { kind: "text", markdown: "# Paper", pictures: [], unreadablePages: [3, 5, 6, 7] };
    await createNoteFromPdf("papers/Paper.pdf");
    expect(toast.warning).toHaveBeenCalledWith("Note created without pages 3 and 5–7", expect.anything());
    expect(drawPageAreas).not.toHaveBeenCalled();
  });

  it("writes nothing once another folder is open", async () => {
    const pending = createNoteFromPdf("papers/Paper.pdf");
    useStore.setState({ target: { kind: "folder", path: "/other" } } as never);
    await pending;
    expect(saved).toEqual([]);
    expect(toast.dismiss).toHaveBeenCalledWith("t");
  });

  it("makes one note for two quick clicks", async () => {
    drawPageAreas.mockResolvedValue([null]);
    await Promise.all([createNoteFromPdf("papers/Paper.pdf"), createNoteFromPdf("papers/Paper.pdf")]);
    expect(saved).toHaveLength(1);
  });
});

it("writes page numbers as ranges", () => {
  expect(pageRanges([4])).toBe("4");
  expect(pageRanges([1, 2])).toBe("1, 2");
  expect(pageRanges([1, 2, 3, 8])).toBe("1–3 and 8");
});

it("only replaces a line that is a picture's own", () => {
  expect(placePictures("see glade-pdf-picture-1 here\nglade-pdf-picture-1", [table(1, 1)], ["a.png"])).toBe("see glade-pdf-picture-1 here\n![Table 1 \\[a\\]](a.png)");
});

it("keeps images that stood side by side together, apart from the note for one that is missing", () => {
  const pictures = [table(1, 1), table(2, 1)].map((picture) => ({ ...picture, alt: "", markdown: "" }));
  const row = "glade-pdf-picture-1\nglade-pdf-picture-2";
  expect(placePictures(row, pictures, ["a.png", "b.png"])).toBe("![](a.png)\n![](b.png)");
  expect(placePictures(row, pictures, [null, "b.png"])).toBe("> A figure is missing here: see page 1 of the PDF.\n\n![](b.png)");
});
