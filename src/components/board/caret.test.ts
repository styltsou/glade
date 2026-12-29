import { expect, it } from "vitest";
import { characterBox, sourceCaret } from "./caret";

const at = (source: string, before: string) => {
  const caret = sourceCaret(source, before);
  return `${source.slice(0, caret)}^${source.slice(caret)}`;
};

it("finds the clicked place in the Markdown", () => {
  expect(at("Ship the board", "Ship ")).toBe("Ship ^the board");
  expect(at("Ship the board", "")).toBe("^Ship the board");
  expect(at("a **bold** word", "a bold wo")).toBe("a **bold** wo^rd");
  expect(at("see [[specs]] now", "see specs n")).toBe("see [[specs]] n^ow");
  expect(at("see [plan](./a now.md) now", "see plan n")).toBe("see [plan](./a now.md) n^ow");
  expect(at("see [[./a now.md|plan]] now", "see pl")).toBe("see [[./a now.md|pl^an]] now");
  expect(at("one\n\n- two", "one\n\ntw")).toBe("one\n\n- tw^o");
});

it("finds where a character in a field is, scrolled or not, and leaves nothing behind", () => {
  const field = document.createElement("textarea");
  field.value = "one\nSee @big";
  document.body.append(field);
  const real = Element.prototype.getBoundingClientRect;
  // Ten by twenty each, in the copy the field's text is laid out in.
  Element.prototype.getBoundingClientRect = function () {
    if (this === field) return new DOMRect(100, 50, 300, 60);
    if (this.tagName !== "SPAN") return new DOMRect(0, 0, 300, 60);
    expect(this.textContent).toBe("@");
    const lines = this.previousSibling!.textContent!.split("\n");
    return new DOMRect(lines[lines.length - 1].length * 10, (lines.length - 1) * 20, 10, 20);
  };
  try {
    expect(characterBox(field, 8)).toEqual({ left: 140, top: 70, bottom: 90 });
    field.scrollTop = 15;
    expect(characterBox(field, 8)).toEqual({ left: 140, top: 55, bottom: 75 });
    expect(document.body.children).toHaveLength(1);
  } finally {
    Element.prototype.getBoundingClientRect = real;
    field.remove();
  }
});
