import { describe, expect, it } from "vitest";
import { dropEmptyItems, nameItems } from "./checklist";

describe("writing a checklist", () => {
  it("drops empty items only at the end", () => {
    expect(dropEmptyItems("a\n- [ ] \n- [ ]")).toBe("a");
    expect(dropEmptyItems("a\n- [ ] \n- [ ] b")).toBe("a\n- [ ] \n- [ ] b");
    expect(dropEmptyItems("- [ ] ")).toBe("");
  });
});

describe("names for checklist items", () => {
  let count = 0;
  const read = (list: string, before: ReturnType<typeof nameItems> = []) => nameItems(before, [...list].map((text) => ({ mark: " ", text })), () => count++);
  const ids = (items: ReturnType<typeof nameItems>) => items.map((item) => item.id);

  it("stay with the others when one is removed or added", () => {
    const first = read("abcd");
    const [a, b, c, d] = ids(first);
    expect(ids(read("acd", first))).toEqual([a, c, d]);
    const added = ids(read("abXcd", first));
    expect(added.filter((id) => ids(first).includes(id))).toEqual([a, b, c, d]);
    expect(ids(first)).not.toContain(added[2]);
  });

  it("stay with an item that is rewritten or ticked", () => {
    const first = read("abc");
    expect(ids(read("aXc", first))).toEqual(ids(first));
    expect(ids(nameItems(first, first.map(({ text }, i) => ({ text, mark: i === 1 ? "x" : " " })), () => count++))).toEqual(ids(first));
  });

  it("are never shared, even by items with the same text", () => {
    const first = read("aaa");
    expect(new Set(ids(first)).size).toBe(3);
    expect(new Set(ids(read("aaaa", first))).size).toBe(4);
    expect(new Set(ids(read("ba", first))).size).toBe(2);
  });
});
