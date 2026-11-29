import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startSidebarResize } from "./sidebarResize";

let handle: HTMLDivElement;
const pointer = (type: string, clientX: number, pointerId = 1) => {
  const event = new Event(type) as PointerEvent;
  Object.assign(event, { clientX, pointerId });
  handle.dispatchEvent(event);
};

beforeEach(() => {
  handle = document.createElement("div");
  document.body.append(handle);
  let captured = false;
  handle.setPointerCapture = () => { captured = true; };
  handle.hasPointerCapture = () => captured;
  handle.releasePointerCapture = () => { captured = false; };
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => { handle.remove(); vi.unstubAllGlobals(); });

it("previews the width live, clamps it, and commits the final position once", () => {
  const commit = vi.fn(), end = vi.fn();
  startSidebarResize(handle, { pointerId: 1, clientX: 100 }, 260, commit, end);
  expect(document.documentElement.dataset.resizing).toBe("sidebar");
  pointer("pointermove", 150);
  expect(document.documentElement.style.getPropertyValue("--sidebar-live-width")).toBe("310px");
  pointer("pointermove", 2000, 2); // another pointer is ignored
  expect(document.documentElement.style.getPropertyValue("--sidebar-live-width")).toBe("310px");
  pointer("pointerup", 2000);
  expect(commit).toHaveBeenCalledExactlyOnceWith(600);
  expect(end).toHaveBeenCalledOnce();
  expect(document.documentElement.dataset.resizing).toBeUndefined();
  expect(document.documentElement.style.getPropertyValue("--sidebar-live-width")).toBe("");
});

it("grows a right-edge panel when dragged left, within custom limits", () => {
  const commit = vi.fn();
  startSidebarResize(handle, { pointerId: 1, clientX: 500 }, 300, commit, () => {}, { edge: "right", property: "--panel", kind: "panel", minimum: 250, maximum: 420 });
  pointer("pointerup", 450);
  expect(commit).toHaveBeenCalledWith(350);
  startSidebarResize(handle, { pointerId: 1, clientX: 500 }, 300, commit, () => {}, { edge: "right", minimum: 250, maximum: 420 });
  pointer("pointerup", 900);
  expect(commit).toHaveBeenLastCalledWith(250);
});

it("discards the drag when stopped, and keeps it when the pointer is lost", () => {
  const commit = vi.fn();
  const stop = startSidebarResize(handle, { pointerId: 1, clientX: 100 }, 260, commit, () => {});
  pointer("pointermove", 140);
  stop();
  expect(commit).not.toHaveBeenCalled();
  startSidebarResize(handle, { pointerId: 1, clientX: 100 }, 260, commit, () => {});
  pointer("pointermove", 120);
  window.dispatchEvent(new Event("blur"));
  expect(commit).toHaveBeenCalledExactlyOnceWith(280);
});
