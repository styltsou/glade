import { describe, expect, it } from "vitest";
import { dropEmptyItems } from "./checklist";

describe("writing a checklist", () => {
  it("drops empty items only at the end", () => {
    expect(dropEmptyItems("a\n- [ ] \n- [ ]")).toBe("a");
    expect(dropEmptyItems("a\n- [ ] \n- [ ] b")).toBe("a\n- [ ] \n- [ ] b");
    expect(dropEmptyItems("- [ ] ")).toBe("");
  });
});
