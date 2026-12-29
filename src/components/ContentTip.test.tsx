import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ContentTip } from "./ContentTip";

let root: Root;
let page: HTMLElement;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  page = document.createElement("div");
  const host = document.createElement("div");
  document.body.append(page, host);
  root = createRoot(host);
  act(() => root.render(<TooltipProvider><ContentTip /></TooltipProvider>));
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); document.body.replaceChildren(); });

const tip = () => document.querySelector('[data-slot="tooltip-content"]');
const hover = (element: Element, wait = 500) => act(() => {
  element.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
  vi.advanceTimersByTime(wait);
});

it("takes over a native title as the pointer reaches it, and shows it after a moment", () => {
  page.innerHTML = '<p>Text</p><a href="#" title="Read this">A <b>link</b></a>';
  const link = page.querySelector("a")!;
  hover(page.querySelector("b")!, 100);
  expect(link.hasAttribute("title")).toBe(false);
  expect(link.getAttribute("aria-description")).toBe("Read this");
  expect(tip()).toBeNull();
  act(() => { vi.advanceTimersByTime(400); });
  expect(tip()?.textContent).toContain("Read this");
  hover(page.querySelector("p")!);
  expect(tip()).toBeNull();
  // Taken once, it still shows the next time.
  hover(link);
  expect(tip()?.textContent).toContain("Read this");
  act(() => { document.dispatchEvent(new Event("scroll")); });
  expect(tip()).toBeNull();
});

it("names an element that has nothing else to be called", () => {
  page.innerHTML = '<a href="#" title="https://example.com"></a>';
  hover(page.querySelector("a")!);
  expect(page.querySelector("a")!.getAttribute("aria-label")).toBe("https://example.com");
});

it("changes nothing in an editor, and leaves its links to their card", () => {
  page.innerHTML = '<div class="tiptap"><a href="a.md" data-title="Link">a</a><img title="" data-title="Picture"><i title="Raw">i</i></div>';
  hover(page.querySelector("a")!);
  expect(tip()).toBeNull();
  hover(page.querySelector("img")!);
  expect(tip()?.textContent).toContain("Picture");
  hover(page.querySelector("i")!);
  expect(page.querySelector("i")!.title).toBe("Raw");
});
