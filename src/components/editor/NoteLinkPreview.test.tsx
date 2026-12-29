import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { classifyLinks } from "@/lib/openLink";
import { NoteLinkPreview } from "./NoteLinkPreview";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/lib/openLink", () => ({ classifyLinks: vi.fn() }));
const { knownCover, requestCover } = vi.hoisted(() => ({
  knownCover: vi.fn(() => "blob:first-page"),
  requestCover: vi.fn(() => () => {}),
}));
vi.mock("@/lib/pdfCover", () => ({ knownCover, requestCover }));
const initial = useStore.getState();
afterEach(() => { vi.useRealTimers(); useStore.setState(initial, true); document.body.replaceChildren(); });

it("previews a relative note and opens it beside the source pane", async () => {
  vi.useFakeTimers();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div"); document.body.append(host);
  const pane = document.createElement("div"); document.body.append(pane);
  pane.innerHTML = '<div class="tiptap"><a href="target.md">Target</a></div>';
  const ref = createRef<HTMLElement>(); Object.defineProperty(ref, "current", { value: pane });
  const focusGroup = vi.fn(); const openNote = vi.fn();
  useStore.setState({ focusGroup, openNote, noteCache: { "folder/target.md": { id: "x", path: "folder/target.md", title: "Target", body: "# Target\n\n**Preview** text", preview: "Preview text", tags: [], created: null, updated: null } } });
  vi.mocked(classifyLinks).mockResolvedValue([{ href: "target.md", kind: "inside", rel: "folder/target.md", abs: "/notes/folder/target.md" }]);
  const root = createRoot(host);
  act(() => root.render(<TooltipProvider><NoteLinkPreview pane={ref} from="folder/source.md" paneIndex={1} /></TooltipProvider>));
  act(() => pane.querySelector("a")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(classifyLinks).toHaveBeenCalledWith("folder/source.md", ["target.md"]);
  expect(document.body.textContent).toContain("Preview text");
  expect(document.querySelector("[role=dialog] strong")?.textContent).toBe("Preview");
  expect(document.querySelector("[role=dialog] h1")).toBeNull();
  const side = document.querySelector<HTMLButtonElement>('button[aria-label="Open to side"]')!;
  act(() => side.click());
  expect(focusGroup).toHaveBeenCalledWith(1);
  expect(openNote).toHaveBeenCalledWith("folder/target.md", "side");
  act(() => root.unmount());
});

it("previews a PDF link with the top of its first page", async () => {
  vi.useFakeTimers();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  knownCover.mockClear();
  const host = document.createElement("div"); document.body.append(host);
  const pane = document.createElement("div"); document.body.append(pane);
  pane.innerHTML = '<div class="tiptap"><a href="report.pdf">report.pdf</a></div>';
  const ref = createRef<HTMLElement>(); Object.defineProperty(ref, "current", { value: pane });
  const focusGroup = vi.fn(); const openNote = vi.fn();
  useStore.setState({ target: { kind: "folder", path: "/notes" }, focusGroup, openNote });
  vi.mocked(classifyLinks).mockResolvedValue([{ href: "report.pdf", kind: "file", rel: "folder/report.pdf", abs: "/notes/folder/report.pdf", modified: "m1" }]);
  const root = createRoot(host);
  act(() => root.render(<TooltipProvider><NoteLinkPreview pane={ref} from="folder/source.md" paneIndex={1} /></TooltipProvider>));
  const link = pane.querySelector("a")!;
  act(() => link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(knownCover).toHaveBeenCalledWith("/notes/folder/report.pdf", "m1");
  expect(document.querySelector("[role=dialog]")?.getAttribute("aria-label")).toBe("Preview report.pdf");
  expect(document.querySelector<HTMLImageElement>("[role=dialog] img")?.src).toBe("blob:first-page");
  const side = document.querySelector<HTMLButtonElement>('button[aria-label="Open to side"]')!;
  act(() => side.click());
  expect(openNote).toHaveBeenCalledWith("folder/report.pdf", "side");
  act(() => root.unmount());
});

it("says so when a link leads to nothing, until the pointer leaves it", async () => {
  vi.useFakeTimers();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div"); document.body.append(host);
  const pane = document.createElement("div"); document.body.append(pane);
  pane.innerHTML = '<div class="tiptap"><a href="gone.md">Gone</a></div>';
  const ref = createRef<HTMLElement>(); Object.defineProperty(ref, "current", { value: pane });
  vi.mocked(classifyLinks).mockResolvedValue([{ href: "gone.md", kind: "missing", rel: null, abs: "/notes/gone.md" }]);
  const root = createRoot(host);
  act(() => root.render(<TooltipProvider><NoteLinkPreview pane={ref} from="source.md" paneIndex={0} /></TooltipProvider>));
  const link = pane.querySelector("a")!;
  act(() => link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  await act(async () => { await vi.advanceTimersByTimeAsync(350); });
  expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain("Not found");
  act(() => link.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
  expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();
  act(() => root.unmount());
});
