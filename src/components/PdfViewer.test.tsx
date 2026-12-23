import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { invoke, viewer, engine } = vi.hoisted(() => ({ invoke: vi.fn(), viewer: vi.fn(), engine: { warmup: vi.fn() } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@embedpdf/engine", () => ({ localEngine: () => engine }));
vi.mock("@embedpdf/viewer-react", () => ({
  PDFViewer: (props: { elementRef?: (element: HTMLElement | null) => void }) => {
    viewer(props);
    return <div data-pdf-viewer ref={props.elementRef} />;
  },
  ToolbarItem: () => null,
  Region: () => null,
  Panel: () => null,
  useCommand: () => ({ visible: false }),
}));
import { PdfViewer, bubblePlace, findQueryOf, mayTakeFocus } from "./PdfViewer";
import { useStore } from "@/store";
import { clearPdfCache, rememberPdfPlace } from "@/lib/pdfCache";

const initial = useStore.getState();
let host: HTMLDivElement;
let root: Root;
const render = (path = "Report.PDF") => act(async () => root.render(<PdfViewer path={path} />));

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState(initial, true);
  invoke.mockReset().mockResolvedValue(new Uint8Array([37, 80, 68, 70, 255]).buffer);
  viewer.mockReset();
  clearPdfCache();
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
  expect(props.src.kind).toBe("bytes");
  expect(props.src.id).toMatch(/^Report\.PDF#\d+$/);
  expect(props.src.bytes.byteLength).toBe(5);
  expect(props.engine).toBe(engine);
  expect(props.plugins.render).toEqual({ format: "bmp" });
  expect(props.readOnly).toBe(true);
  expect(props.features).toEqual({ "documents.open": false, "documents.tabs": false, comments: false });
});

it("opens fitted to the width up to 100%, with only reading controls in the toolbar", async () => {
  await render();
  const props = viewer.mock.lastCall![0];
  expect(props.plugins.stage.zoom).toEqual({ mode: "automatic" });
  // Page moves jump, they don't glide.
  expect(props.plugins.stage.scrollBehavior).toBe("instant");

  const calls: unknown[][] = [];
  const layout = new Proxy({} as Record<string, (...args: unknown[]) => unknown>, {
    get: (_, name) => (...args: unknown[]) => {
      calls.push([name, ...args]);
      return layout;
    },
  });
  props.layout(layout);

  expect(calls).toContainEqual(["tabs", "never"]);
  expect(calls).toContainEqual([
    "remove",
    ["menu:document", "panel:thumbnails", "menu:view", "zoom", "tool:pan", "tool:pointer", "panel:comments", "panel:search"],
    { from: "main" },
  ]);
  expect(calls).toContainEqual(["add", { custom: "glade-breadcrumbs" }, { to: "main", section: "start" }]);
  expect(calls).toContainEqual(["add", { custom: "glade-controls" }, { to: "main", section: "end" }]);
  expect(calls).toContainEqual(["addPanel", "glade-thumbnails", { side: "end", present: "dock", width: 224, title: "Thumbnails" }]);
  expect(calls).toContainEqual(["removeBar", "pager"]);
  // Glade draws its own selection bubble.
  expect(calls).toContainEqual(["removeBar", "selection"]);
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
  expect(viewer.mock.lastCall![0].src.id).toMatch(/^new\.pdf#/);
  expect(viewer.mock.lastCall![0].src.bytes.byteLength).toBe(5);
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

it("keeps the open document when a loose PDF reads the same on focus", async () => {
  useStore.setState({ target: { kind: "file", path: "/Report.PDF" }, pollExternal: true });
  await render("/Report.PDF");
  const first = viewer.mock.lastCall![0].src;
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(viewer.mock.lastCall![0].src).toBe(first);
});

it("opens changed bytes in place of the old ones", async () => {
  useStore.setState({ target: { kind: "file", path: "/Report.PDF" }, pollExternal: true });
  await render("/Report.PDF");
  const first = viewer.mock.lastCall![0].src;
  invoke.mockResolvedValueOnce(new Uint8Array([37, 80, 68, 70, 1, 2]).buffer);
  await act(async () => window.dispatchEvent(new Event("focus")));
  const next = viewer.mock.lastCall![0].src;
  expect(next.bytes.byteLength).toBe(6);
  expect(next.id).not.toBe(first.id);
});

it("reopens a PDF from its cached bytes without reading it again", async () => {
  useStore.setState({ entries: [{ name: "Report.PDF", path: "Report.PDF", isDir: false, modified: 7 }] as never });
  await render();
  await act(async () => root.unmount());
  root = createRoot(host);
  await render();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(viewer.mock.lastCall![0].src.bytes.byteLength).toBe(5);
});

it("gives each open of the same PDF its own document id", async () => {
  const other = document.createElement("div");
  document.body.append(other);
  const second = createRoot(other);
  await render();
  await act(async () => second.render(<PdfViewer path="Report.PDF" />));
  const ids = viewer.mock.calls.map(([props]) => props.src?.id).filter(Boolean);
  expect(new Set(ids).size).toBe(2);
  act(() => second.unmount());
  other.remove();
});

it("shows one loading state until the viewer's document opens", async () => {
  await render();
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
  const props = viewer.mock.lastCall![0];
  let status = "loading";
  let notify!: (value: string) => void;
  props.onReady({
    documents: { getActive: () => ({ status }) },
    watch: (read: () => string, onChange: (value: string) => void) => {
      notify = onChange;
      onChange(read());
      return () => {};
    },
  });
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  status = "ready";
  await act(async () => notify(status));
  expect(host.querySelector('[role="status"]')).toBeNull();
});

it("keeps the loading cover up until a saved place is applied", async () => {
  rememberPdfPlace("tab-1:/Report.PDF", { pageIndex: 3 });
  await act(async () => root.render(<PdfViewer path="Report.PDF" tabId="tab-1" />));
  const props = viewer.mock.lastCall![0];
  await act(async () => props.onReady({
    documents: { getActive: () => ({ status: "ready" }) },
    watch: (read: () => string, onChange: (value: string) => void) => { onChange(read()); return () => {}; },
  }));
  // The document is ready, but RememberPlace (in the mocked header region) hasn't placed it.
  expect(host.querySelector('[role="status"]')).not.toBeNull();
});

/** The mocked viewer element, given the shadow root and focus root the real one has. */
function viewerWithFocusRoot() {
  const element = host.querySelector<HTMLElement>("[data-pdf-viewer]")!;
  const focusRoot = document.createElement("div");
  focusRoot.tabIndex = -1;
  focusRoot.setAttribute("data-epdf-focus-root", "");
  element.attachShadow({ mode: "open" }).append(focusRoot);
  return { element, focusRoot };
}

const openDocument = (props: { onReady: (viewer: unknown) => void }) => act(async () => props.onReady({
  documents: { getActive: () => ({ status: "ready" }) },
  watch: (read: () => string, onChange: (value: string) => void) => { onChange(read()); return () => {}; },
}));

it("takes the keyboard when its document opens, so the page keys work at once", async () => {
  await render();
  const { element, focusRoot } = viewerWithFocusRoot();
  await openDocument(viewer.mock.lastCall![0]);
  expect(element.shadowRoot!.activeElement).toBe(focusRoot);
});

it("leaves the keyboard alone in an unfocused split pane or a field being typed in", async () => {
  await act(async () => root.render(<PdfViewer path="Report.PDF" focused={false} />));
  const first = viewerWithFocusRoot();
  await openDocument(viewer.mock.lastCall![0]);
  expect(first.element.shadowRoot!.activeElement).toBeNull();

  act(() => root.unmount());
  root = createRoot(host);
  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  await render();
  const second = viewerWithFocusRoot();
  await openDocument(viewer.mock.lastCall![0]);
  expect(document.activeElement).toBe(field);
  expect(second.element.shadowRoot!.activeElement).toBeNull();
  field.remove();
});

it("hands over focus from clicked controls but not from fields, dialogs or a keyboard-walked tab strip", () => {
  expect(mayTakeFocus(null)).toBe(true);
  expect(mayTakeFocus(document.body)).toBe(true);
  const box = document.createElement("div");
  box.innerHTML = `
    <button id="tree-row">Report.pdf</button>
    <input id="field" />
    <div contenteditable="true" id="note"></div>
    <div role="dialog"><button id="in-dialog">OK</button></div>
    <div role="tablist"><button role="tab" id="tab">Report.pdf</button></div>`;
  document.body.append(box);
  const byId = (id: string) => box.querySelector(`#${id}`)!;
  expect(mayTakeFocus(byId("tree-row"))).toBe(true);
  expect(mayTakeFocus(byId("field"))).toBe(false);
  expect(mayTakeFocus(byId("in-dialog"))).toBe(false);
  const tab = byId("tab") as HTMLButtonElement;
  const visible = vi.spyOn(tab, "matches").mockImplementation((selector) => selector === ":focus-visible");
  expect(mayTakeFocus(tab)).toBe(false);
  visible.mockReturnValue(false);
  expect(mayTakeFocus(tab)).toBe(true);
  box.remove();
});

it("puts the selection bubble above the text, below it without room, and keeps it in view", () => {
  const view = { width: 800, height: 600 };
  const bubble = { width: 140, height: 36 };
  // Centered above, clear of the grip's knob (12px) plus the note bubble's 8px gap.
  expect(bubblePlace({ x: 300, y: 300, width: 200, height: 20 }, bubble, view)).toEqual({ left: 330, top: 300 - 20 - 36 });
  // No room above: below the text.
  expect(bubblePlace({ x: 300, y: 30, width: 200, height: 20 }, bubble, view)).toEqual({ left: 330, top: 30 + 20 + 20 });
  // Near an edge: held 8px inside the view.
  expect(bubblePlace({ x: 0, y: 300, width: 40, height: 20 }, bubble, view)!.left).toBe(8);
  expect(bubblePlace({ x: 780, y: 300, width: 40, height: 20 }, bubble, view)!.left).toBe(800 - 140 - 8);
  // Text scrolled out of view: no bubble.
  expect(bubblePlace({ x: 300, y: -60, width: 200, height: 20 }, bubble, view)).toBeNull();
  expect(bubblePlace({ x: 300, y: 640, width: 200, height: 20 }, bubble, view)).toBeNull();
});

it("finds selected text as one line", () => {
  expect(findQueryOf("  the quick\nbrown   fox\n")).toBe("the quick brown fox");
  expect(findQueryOf(" \n ")).toBe("");
});
