import { describe, expect, it } from "vitest";
import { rankFiles } from "./fileSearch";

const file = (path: string, more: { title?: string; tags?: string[]; preview?: string; modified?: string } = {}) => ({
  id: path, path, title: path.split("/").pop()!.replace(/\.md$/, ""), tags: [] as string[], ...more,
});
const order = (...args: Parameters<typeof rankFiles>) => rankFiles(...args).map((f) => f.path);

describe("rankFiles", () => {
  it("finds a PDF by its words in any order, whatever separates them", () => {
    const pdf = file("papers/attention_is_all-you_need.pdf");
    for (const query of ["attention is all", "need attention", "all_you", "papers attention"]) {
      expect(order([pdf, file("other.md")], [], query)).toEqual([pdf.path]);
    }
    expect(order([pdf], [], "attention zebra")).toEqual([]);
  });

  it("puts title before path, tag and text", () => {
    const files = [
      file("plan/a.md"),
      file("b.md", { tags: ["plan"] }),
      file("c.md", { title: "Our plan" }),
      file("plan.pdf"),
      file("d.md", { title: "Planning" }),
    ];
    const text = [file("words.md", { preview: "pl an" }), file("text.md", { preview: "the plan is" }), files[0]];
    expect(order(files, text, "plan")).toEqual(["plan.pdf", "d.md", "c.md", "plan/a.md", "b.md", "text.md", "words.md"]);
  });

  it("breaks ties by last opened, then last changed", () => {
    const files = [
      file("note a.md", { modified: "2026-01-01T00:00:00Z" }),
      file("note b.md", { modified: "2026-03-01T00:00:00Z" }),
      file("note c.md"),
      file("note d.md"),
    ];
    expect(order(files, [], "note", ["note d.md", "note c.md"])).toEqual(["note d.md", "note c.md", "note b.md", "note a.md"]);
  });

  it("lists everything it is given when only a tag filter was typed", () => {
    expect(order([file("a.md"), file("b.md")], [], "", ["b.md"])).toEqual(["b.md", "a.md"]);
  });
});
