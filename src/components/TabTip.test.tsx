import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TabTip } from "./TabTip";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The styles hide the name on the smallest tabs, which is what makes one icon-only. */
const render = (iconOnly: boolean) => act(() => root.render(
  <TooltipProvider disableHoverableContent>
    <TabTip action="Close" label={(action) => <>{action}Plan</>} close={<button data-tab-close />}>
      <button role="tab"><span className="tab-name" style={{ display: iconOnly ? "none" : "block" }}>Plan</span></button>
    </TabTip>
  </TooltipProvider>,
));
const tab = () => host.querySelector<HTMLElement>('[role="tab"]')!;
const close = () => host.querySelector<HTMLElement>("[data-tab-close]")!;
const tip = () => document.querySelector('[data-slot="tooltip-content"][data-state$="open"]');
const says = () => !!tip()?.querySelector(".tab-tip-action[data-shown]");
const fire = (target: Element, type: string, relatedTarget: Element | null = null) => act(() => {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget }));
});
/** As a browser reports the pointer going from one element to another. */
const move = (from: Element, to: Element) => {
  fire(from, "pointerout", to);
  fire(to, "pointerover", from);
  fire(to, "pointermove");
};
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it("stays open and says Close when the button takes the icon's place", () => {
  render(true);
  move(document.body, tab());
  wait(500);
  expect(tip()).not.toBeNull();
  expect(says()).toBe(false);
  move(tab(), close());
  expect(says()).toBe(true);
  move(close(), tab());
  expect(tip()).not.toBeNull();
  expect(says()).toBe(false);
  move(tab(), close());
  move(close(), document.body);
  expect(tip()).toBeNull();
});

it("still opens when the button shows before the tooltip does, but not once the pointer left", () => {
  render(true);
  move(document.body, tab());
  wait(350);
  move(tab(), close());
  wait(150);
  expect(says()).toBe(true);
  move(close(), document.body);
  move(document.body, tab());
  move(tab(), close());
  move(close(), document.body);
  wait(1000);
  expect(tip()).toBeNull();
});

it("says Close as the button fades in under a resting pointer, not when it rests beside it", () => {
  render(true);
  close().getBoundingClientRect = () => new DOMRect(10, 0, 20, 20);
  const matches = tab().matches.bind(tab());
  tab().matches = (selector) => selector === ":hover" || matches(selector);
  const fadeAt = (x: number) => act(() => {
    tab().dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: 5 }));
    close().dispatchEvent(Object.assign(new Event("transitionstart", { bubbles: true }), { propertyName: "opacity" }));
  });
  move(document.body, tab());
  wait(500);
  fadeAt(5);
  expect(says()).toBe(false);
  fadeAt(20);
  expect(says()).toBe(true);
});

it("goes away when the button is pressed", () => {
  render(true);
  move(document.body, tab());
  wait(500);
  move(tab(), close());
  fire(close(), "pointerdown");
  expect(tip()).toBeNull();
});

it("closes on a wider tab, where the button is beside the name", () => {
  render(false);
  move(document.body, tab());
  wait(500);
  expect(tip()).not.toBeNull();
  move(tab(), close());
  expect(tip()).toBeNull();
});
