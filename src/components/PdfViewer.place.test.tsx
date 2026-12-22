import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { stage, state, events } = vi.hoisted(() => ({
  stage: { getViewState: vi.fn(), applyViewState: vi.fn() },
  state: { pageCount: 0 },
  events: { camera: null as null | (() => void) },
}));
vi.mock("@embedpdf/engine", () => ({ localEngine: () => ({ warmup: () => {} }) }));
vi.mock("@embedpdf/react/stage", () => ({
  useStage: () => stage,
  useStageState: (select: (s: typeof state) => unknown) => select(state),
  useStageEvent: (_select: unknown, handler: () => void) => { events.camera = handler; },
}));
import { RememberPlace } from "./PdfViewer";
import { clearPdfCache, pdfPlace, rememberPdfPlace } from "@/lib/pdfCache";

let host: HTMLDivElement;
let root: Root;
const onPlaced = vi.fn();
const render = () => act(async () => root.render(<RememberPlace placeKey="tab-1:/Report.pdf" onPlaced={onPlaced} />));
const frame = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  clearPdfCache();
  stage.getViewState.mockReset().mockReturnValue({ pageIndex: 4 });
  stage.applyViewState.mockReset();
  onPlaced.mockReset();
  state.pageCount = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("restores the tab's saved place once the document has pages", async () => {
  rememberPdfPlace("tab-1:/Report.pdf", { pageIndex: 9 });
  await render();
  await frame();
  expect(stage.applyViewState).not.toHaveBeenCalled();
  expect(onPlaced).not.toHaveBeenCalled();

  state.pageCount = 12;
  await render();
  await frame();
  expect(stage.applyViewState).toHaveBeenCalledWith({ pageIndex: 9 });
  expect(onPlaced).toHaveBeenCalledTimes(1);
});

it("starts fresh without a saved place, and saves the place when the tab closes", async () => {
  state.pageCount = 12;
  await render();
  await frame();
  expect(stage.applyViewState).not.toHaveBeenCalled();
  expect(onPlaced).toHaveBeenCalledTimes(1);

  act(() => root.unmount());
  expect(pdfPlace("tab-1:/Report.pdf")).toEqual({ pageIndex: 4 });
  root = createRoot(host);
});

it("saves the place after scrolling settles", async () => {
  vi.useFakeTimers();
  try {
    state.pageCount = 12;
    await render();
    await act(async () => { vi.runOnlyPendingTimers(); });
    stage.getViewState.mockReturnValue({ pageIndex: 7 });
    act(() => events.camera!());
    expect(pdfPlace("tab-1:/Report.pdf")).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(pdfPlace("tab-1:/Report.pdf")).toEqual({ pageIndex: 7 });
  } finally {
    vi.useRealTimers();
  }
});

it("does not save before the document is placed", async () => {
  await render();
  act(() => root.unmount());
  expect(pdfPlace("tab-1:/Report.pdf")).toBeNull();
  root = createRoot(host);
});
