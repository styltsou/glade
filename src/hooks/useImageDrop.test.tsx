import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ handler: null as null | ((event: { payload: unknown }) => void) }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: (handler: typeof native.handler) => { native.handler = handler; return Promise.resolve(() => {}); } }),
}));
import { useImageDrop } from "./useImageDrop";

let host: HTMLDivElement;
let root: Root;
let under: Element | null = null;
const Drops = () => { useImageDrop(true); return null; };
const send = (type: string, paths: string[] = []) => native.handler!({ payload: { type, paths, position: { x: 1, y: 1 } } });

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  host.innerHTML = '<div></div><p data-drag-id="k:1"><b>One</b></p><p data-drag-id="k:2">Two</p><p data-drag-id="c:1">Column</p>';
  document.body.append(host);
  document.elementFromPoint = () => under;
  root = createRoot(host.firstElementChild!);
  act(() => root.render(<Drops />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const marked = () => [...document.querySelectorAll("[data-drop]")].map((card) => card.textContent);

it("marks the card images are over, and gives them to it", () => {
  const dropped = vi.fn();
  host.addEventListener("glade:drop-images", (event) => dropped((event.target as HTMLElement).dataset.dragId, (event as CustomEvent).detail));
  under = host.querySelector("b");
  send("enter", ["/a.png", "/notes.txt"]);
  expect(marked()).toEqual(["One"]);
  under = host.querySelector('[data-drag-id="k:2"]');
  send("over");
  expect(marked()).toEqual(["Two"]);
  under = host.querySelector('[data-drag-id="c:1"]');
  send("over");
  expect(marked()).toEqual([]);
  under = host.querySelector("b");
  send("over");
  send("leave");
  expect(marked()).toEqual([]);
  send("drop", ["/a.png", "/notes.txt"]);
  expect(marked()).toEqual([]);
  expect(dropped.mock.calls).toEqual([["k:1", ["/a.png"]]]);
});

it("leaves files that aren't images alone", () => {
  under = host.querySelector("b");
  send("enter", ["/notes.txt"]);
  send("over");
  expect(marked()).toEqual([]);
});
