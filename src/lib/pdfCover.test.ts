import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const drawFirstPage = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@/lib/pdfEngine", () => ({ drawFirstPage, pdfEngine: () => ({ warmup: () => {} }) }));

/** What is on disk, and how a PDF is read. */
let disk: Record<string, ArrayBuffer>;
let read: () => Promise<ArrayBuffer>;

let made = 0;
let cover: typeof import("./pdfCover");
beforeEach(async () => {
  vi.resetModules();
  disk = {};
  read = async () => new ArrayBuffer(1);
  invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "pdf_cover") return disk[args.path] ?? new ArrayBuffer(0);
    if (command === "read_pdf") return read();
  });
  drawFirstPage.mockReset().mockResolvedValue(Object.assign(new Blob(), { arrayBuffer: async () => new ArrayBuffer(3) }));
  URL.createObjectURL = vi.fn(() => `blob:${++made}`);
  URL.revokeObjectURL = vi.fn();
  cover = await import("./pdfCover");
});
const ask = (path: string, stamp = "1") => new Promise<string | null>((done) => void cover.requestCover(path, path, stamp, done));
const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name);
const reads = () => calls("read_pdf").map(([, args]) => args.path);

it("keeps a picture until the file changes", async () => {
  expect(cover.knownCover("a.pdf", "1")).toBeUndefined();
  const [first, same] = await Promise.all([ask("a.pdf"), ask("a.pdf")]);
  expect(same).toBe(first);
  expect(reads()).toEqual(["a.pdf"]);
  expect(cover.knownCover("a.pdf", "1")).toBe(first);
  expect(cover.knownCover("a.pdf", "2")).toBeUndefined();
  expect(await ask("a.pdf", "2")).not.toBe(first);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
});

it("does without a picture that can't be drawn, and doesn't try again", async () => {
  drawFirstPage.mockRejectedValue(new Error("locked"));
  expect(await ask("a.pdf")).toBeNull();
  expect(cover.knownCover("a.pdf", "1")).toBeNull();
});

it("draws two at a time and skips what is no longer wanted", async () => {
  let finish = () => {};
  read = () => new Promise((done) => { const before = finish; finish = () => { before(); done(new ArrayBuffer(1)); }; });
  const got = vi.fn();
  for (const path of ["a", "b"]) cover.requestCover(path, path, "1", got);
  const cancel = cover.requestCover("c", "c", "1", got);
  const last = ask("d");
  await vi.waitFor(() => expect(reads()).toEqual(["a", "b"]));
  // Looked up on disk at once, and waiting to be drawn.
  expect(calls("pdf_cover")).toHaveLength(4);
  cancel();
  finish();
  await vi.waitFor(() => expect(reads()).toEqual(["a", "b", "d"]));
  finish();
  await last;
  expect(got).toHaveBeenCalledTimes(2);
});

it("shows one drawn in an earlier run without reading the PDF, and saves a new one", async () => {
  disk["old.pdf"] = new ArrayBuffer(5);
  expect(await ask("old.pdf")).toMatch(/^blob:/);
  expect(calls("read_pdf")).toEqual([]);
  await ask("dir/né w.pdf");
  await vi.waitFor(() => expect(calls("save_pdf_cover")).toHaveLength(1));
  expect(calls("save_pdf_cover")[0][2].headers).toEqual({ "x-path": "dir%2Fn%C3%A9%20w.pdf", "x-stamp": "1" });
});
