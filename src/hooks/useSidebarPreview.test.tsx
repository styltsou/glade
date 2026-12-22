import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useSidebarPreview, type SidebarPreview } from "./useSidebarPreview";

let host: HTMLDivElement;
let root: Root;
let preview: SidebarPreview;

function Harness() {
  preview = useSidebarPreview(true);
  return (
    <div>
      <div id="toggle" data-sidebar-preview-zone onPointerEnter={preview.enter} onPointerLeave={preview.leave} />
      <div id="panel" data-sidebar-preview-zone data-sidebar-preview-panel onPointerEnter={preview.enter} onPointerLeave={preview.leave} />
    </div>
  );
}

const toggle = () => host.querySelector("#toggle")!;
const panel = () => host.querySelector("#panel")!;
const fire = (type: string, init: PointerEventInit, target: EventTarget) =>
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse", ...init }));
  });
const hover = () => fire("pointerover", { clientX: 150, clientY: 50 }, toggle());
const leaveToPage = () => fire("pointerout", { clientX: 150, clientY: 50, relatedTarget: document.body }, toggle());
const move = (x: number, y: number, target: EventTarget = window) => fire("pointermove", { clientX: x, clientY: y }, target);
const open = () => act(() => void vi.advanceTimersByTime(350));

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Harness />));
  // The peek's box: below the toggle, 200 by 300.
  panel().getBoundingClientRect = () => ({
    x: 100, y: 100, left: 100, top: 100, right: 300, bottom: 400, width: 200, height: 300,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("useSidebarPreview", () => {
  it("opens after a hover and stays open while the pointer crosses toward the peek", () => {
    hover();
    open();
    expect(preview.open).toBe(true);
    leaveToPage();
    move(150, 80);
    expect(preview.open).toBe(true);
    move(290, 380);
    expect(preview.open).toBe(true);
  });

  it("closes when the pointer turns away or moves past the peek", () => {
    hover();
    open();
    leaveToPage();
    move(50, 20);
    expect(preview.open).toBe(false);
  });

  it("closes once the pointer is past the peek", () => {
    hover();
    open();
    leaveToPage();
    move(150, 450);
    expect(preview.open).toBe(false);
  });

  it("does not chase once the pointer is back over a zone", () => {
    hover();
    open();
    leaveToPage();
    move(150, 150, panel());
    move(50, 20);
    expect(preview.open).toBe(true);
  });

  it("stays open moving straight from one zone to another", () => {
    hover();
    open();
    fire("pointerout", { clientX: 150, clientY: 50, relatedTarget: panel() }, toggle());
    expect(preview.open).toBe(true);
  });

  it("cancels a pending open when the pointer leaves early", () => {
    hover();
    leaveToPage();
    open();
    expect(preview.open).toBe(false);
  });
});
