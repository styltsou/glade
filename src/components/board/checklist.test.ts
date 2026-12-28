import { describe, expect, it } from "vitest";
import { dropEmptyItems, nextItem } from "./checklist";

describe("writing a checklist", () => {
  it("starts the next item, keeping the indent and bullet", () => {
    expect(nextItem("a\n  * [x] one", 13)).toEqual({ value: "a\n  * [x] one\n  * [ ] ", caret: 22 });
  });

  it("ends the list from an empty item", () => {
    expect(nextItem("a\n- [ ] ", 8)).toEqual({ value: "a\n", caret: 2 });
  });

  it("leaves other lines alone", () => {
    expect(nextItem("- [ ] one\nplain", 15)).toBeNull();
    expect(nextItem("- plain", 7)).toBeNull();
  });

  it("drops empty items only at the end", () => {
    expect(dropEmptyItems("a\n- [ ] \n- [ ]")).toBe("a");
    expect(dropEmptyItems("a\n- [ ] \n- [ ] b")).toBe("a\n- [ ] \n- [ ] b");
    expect(dropEmptyItems("- [ ] ")).toBe("");
  });
});
