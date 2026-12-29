import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CardTip, TooltipProvider, TruncatedTip } from "./tooltip";

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(
    // As the app sets it.
    <TooltipProvider disableHoverableContent>
      <CardTip name="Short"><div id="short"><span data-truncate>Short</span></div></CardTip>
      <CardTip name="A long name">
        <div id="long">
          <span data-truncate>A long name</span>
          <p id="body">Text</p>
          <TruncatedTip label="A long tag"><b id="tag"><span data-truncate>A long tag</span></b></TruncatedTip>
        </div>
      </CardTip>
      <CardTip name="Another long name"><div id="next"><span data-truncate>Another long name</span></div></CardTip>
    </TooltipProvider>,
  ));
  // The test page has no layout: say which texts are cut off.
  for (const el of host.querySelectorAll("[data-truncate]")) {
    if (el.textContent !== "Short") Object.defineProperty(el, "scrollWidth", { value: 500 });
  }
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

let over: Element | null = null;
/** Moves the pointer onto an element and rests there. */
async function rest(id: string, ms: number) {
  const target = host.querySelector(`#${id}`)!;
  await act(async () => {
    over?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: target }));
    target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: over }));
    target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true }));
    over = target;
    await vi.advanceTimersByTimeAsync(ms);
  });
  return document.querySelector("[data-slot=tooltip-content]")?.firstChild?.textContent ?? null;
}

it("says a card's cut-off name from anywhere on it, after a wait that a short name does not use up", async () => {
  over = null;
  expect(await rest("short", 2000)).toBeNull();
  expect(await rest("body", 600)).toBeNull();
  expect(await rest("body", 200)).toBe("A long name");
  // It stays while the pointer rests, and the next card's follows at once.
  expect(await rest("body", 5000)).toBe("A long name");
  expect(await rest("next", 50)).toBe("Another long name");
});

it("says a cut-off tag's own name on the tag", async () => {
  over = null;
  expect(await rest("tag", 2000)).toBe("A long tag");
});
