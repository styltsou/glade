import { expect, it } from "vitest";
import { contextFor } from "@/lib/assistant";
import { instructionsFor } from "@/store/assistant";
import { pdfReaderFor, pdfSnapshot, registerPdfReader } from "./pdfContext";

it("sends a PDF as its path, with the page in view and the selection from an open viewer", async () => {
  expect(contextFor(await pdfSnapshot("folder:/n", "papers/Paper.pdf"))).toEqual({ note: "Paper.pdf", path: "papers/Paper.pdf", pdf: true, selectedPassage: "" });
  const stop = registerPdfReader({ path: "papers/Paper.pdf", place: () => ({ page: 2, pages: 9 }), selected: async () => "Quoted" });
  try {
    expect(contextFor(await pdfSnapshot("folder:/n", "papers/Paper.pdf", "Paper"))).toEqual({ note: "Paper", path: "papers/Paper.pdf", pdf: true, page: 2, pageCount: 9, selectedPassage: "Quoted" });
  } finally { stop(); }
  expect(pdfReaderFor("papers/Paper.pdf")).toBeUndefined();
});

it("uses the newest viewer when a PDF is open in two panes", () => {
  const first = { path: "a.pdf", place: () => null, selected: async () => "" };
  const second = { ...first };
  const stops = [registerPdfReader(first), registerPdfReader(second)];
  expect(pdfReaderFor("a.pdf")).toBe(second);
  stops[1]();
  expect(pdfReaderFor("a.pdf")).toBe(first);
  stops[0]();
});

it("tells the agent to read attached PDFs with its own tools", () => {
  expect(instructionsFor({ kind: "folder", path: "/n" })).toContain("An attached PDF (`pdf: true`) comes without its text");
  expect(instructionsFor({ kind: "file", path: "/n/Paper.pdf" })).toContain("It is a PDF; read it with your own tools.");
  expect(instructionsFor({ kind: "file", path: "/n/Plan.md" })).toContain("Its current text is attached.");
});
