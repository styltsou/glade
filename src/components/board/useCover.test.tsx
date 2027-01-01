import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `glade-img://localhost${path}`, invoke: vi.fn(), Channel: class {}, isTauri: () => false }));
import { CardFront } from "./CardFront";

const host = document.body.appendChild(document.createElement("div"));
const root = createRoot(host);
afterEach(() => act(() => root.render(null)));

const two = (picture: string) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => root.render(["One", "Two"].map((title) => <CardFront key={title} text={`${title}\n\n![](${picture})`} notePath="/notes/board.md" />)));
  return [...host.querySelectorAll("img")];
};

it("hides a missing cover on every card that has it", () => {
  const covers = two("gone.png");
  for (const cover of covers) act(() => void cover.dispatchEvent(new Event("error")));
  expect(covers.map((cover) => cover.parentElement!.classList.contains("hidden"))).toEqual([true, true]);
});

it("shows a cover in its own shape on every card that has it", () => {
  const covers = two("same.png");
  expect(covers).toHaveLength(2);
  for (const cover of covers) {
    Object.defineProperties(cover, { naturalWidth: { value: 1200 }, naturalHeight: { value: 800 } });
    act(() => void cover.dispatchEvent(new Event("load")));
  }
  expect(covers.map((cover) => [cover.getAttribute("width"), cover.getAttribute("height")])).toEqual([["1200", "800"], ["1200", "800"]]);
});
