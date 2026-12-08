import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { invoke, viewer } = vi.hoisted(() => ({ invoke: vi.fn(), viewer: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@embedpdf/viewer-react", () => ({
  PDFViewer: (props: unknown) => { viewer(props); return <div data-pdf-viewer />; },
}));
import { PdfViewer } from "./PdfViewer";
import { useStore } from "@/store";

const initial = useStore.getState();
let host: HTMLDivElement;
let root: Root;
const render = (path = "Report.PDF") => act(async () => root.render(<PdfViewer path={path} />));

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState(initial, true);
  invoke.mockReset().mockResolvedValue(new Uint8Array([37, 80, 68, 70, 255]).buffer);
  viewer.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

it("hands local binary bytes to a read-only viewer without a second tab system", async () => {
  await render();
  expect(invoke).toHaveBeenCalledWith("read_pdf", { path: "Report.PDF" });
  const props = viewer.mock.lastCall![0];
  expect(props.src).toBeInstanceOf(File);
  expect(props.src.name).toBe("Report.PDF");
  expect(props.src.size).toBe(5);
  expect(props.readOnly).toBe(true);
  expect(props.features).toEqual({ "documents.open": false, "documents.tabs": false, comments: false });
});

it("shows a read error and lets the user retry", async () => {
  invoke.mockRejectedValueOnce("File no longer exists");
  await render();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("File no longer exists");
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  expect(host.querySelector("[data-pdf-viewer]")).not.toBeNull();
});

it("ignores a stale read when another PDF opens", async () => {
  let finish!: (bytes: ArrayBuffer) => void;
  invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await render("old.pdf");
  await render("new.pdf");
  await act(async () => finish(new ArrayBuffer(99)));
  expect(viewer.mock.lastCall![0].src.name).toBe("new.pdf");
  expect(viewer.mock.lastCall![0].src.size).toBe(5);
});

it("reloads the PDF after filesystem changes", async () => {
  await render();
  await act(async () => useStore.getState().handleExternalChange({ path: "/Report.PDF", kind: "modified" }));
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("keeps the PDF open when unrelated files change", async () => {
  await render();
  await act(async () => useStore.getState().handleExternalChange({ path: "/notes.md", kind: "modified" }));
  await act(async () => useStore.setState({ filesVersion: initial.filesVersion + 2 }));
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("checks a loose PDF on focus when watching is unavailable", async () => {
  useStore.setState({ target: { kind: "file", path: "/Report.PDF" }, pollExternal: true });
  await render("/Report.PDF");
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(invoke).toHaveBeenCalledTimes(2);
});
