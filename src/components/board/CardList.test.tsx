import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CardList } from "./CardList";

// There is no layout here: a card is 40 high, and a column as high as its cards.
let host: HTMLElement;
let root: Root;
let animate: Mock<(element: Element, frames: Record<string, string[]>, timing?: unknown) => unknown>;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("section");
  document.body.append(host);
  const cards = () => [...host.querySelectorAll("[data-drag-id]")];
  Object.defineProperty(host, "offsetHeight", { get: () => cards().length * 40 });
  animate = vi.fn(() => ({ cancel: vi.fn(), play: vi.fn(), currentTime: 0, onfinish: null }));
  (Element.prototype as any).animate = function (this: Element, frames: Record<string, string[]>, timing: unknown) { return animate(this, frames, timing); };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, Math.max(0, cards().indexOf(this)) * 40, 200, 40);
  });
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (Element.prototype as any).animate;
  vi.restoreAllMocks();
});

const show = (cards: string[], more: { carried?: string; along?: string[]; still?: boolean; writing?: boolean; isNew?: boolean } = {}) => act(() => root.render(
  <>
  <header />
  <CardList cards={cards} carried={more.carried ?? null} along={more.along ?? []} still={!!more.still} writing={!!more.writing} isNew={!!more.isNew}>
    {cards.map((id) => <div key={id} data-drag-id={id} />)}
  </CardList>
  </>,
));
const moves = () => animate.mock.calls.map(([element, frames]) => [
  (element as HTMLElement).dataset.dragId ?? "column",
  (frames.height ?? frames.transform)[0],
]);

it("eases the column and the cards that make room, but not the one carried in", () => {
  show(["a", "b"]);
  expect(moves()).toEqual([]);
  show(["a", "x", "b"], { carried: "x" });
  expect(moves()).toEqual([["column", "80px"], ["b", "translateY(-40px)"]]);
  animate.mockClear();
  // Dropped where it already is, nothing moves.
  show(["a", "x", "b"]);
  expect(moves()).toEqual([]);
});

it("grows a column that was just named out of its header", () => {
  show(["a"], { isNew: true });
  expect(moves()).toEqual([["column", "0px"]]);
});

it("deals out the cards that land with the carried one from under it", () => {
  show(["a", "x"], { carried: "x", along: ["y", "z"] });
  show(["a", "x", "y", "z"]);
  expect(moves()).toEqual([["column", "80px"], ["y", "translateY(-40px)"], ["z", "translateY(-80px)"]]);
});

it("puts everything in its place at once for the keyboard, and while a card is written", () => {
  show(["a", "b"]);
  show(["a", "x", "b"], { carried: "x", still: true });
  show(["a", "b"]);
  expect(moves()).toEqual([]);
  show(["a", "b"], { writing: true });
  show(["a", "b", "c"], { writing: true });
  expect(moves()).toEqual([]);
});
