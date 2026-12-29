import { describe, expect, it } from "vitest";
import { cardMarkdown, composeCard, joinChecklist, splitCard, splitChecklist, summarizeCard, withPictures } from "./parts";

describe("card parts", () => {
  it("reads the first line as the title and keeps the gap below it", () => {
    const parts = splitCard("Release\n\nWrite notes");
    expect(parts).toEqual({ title: "Release", description: "Write notes", gap: 1, offset: 2 });
    expect(composeCard(parts.title, parts.description, parts.gap)).toBe("Release\n\nWrite notes");
  });

  it("gives a card that starts with a checklist or a picture no title", () => {
    for (const text of ["- [ ] step", "![](shot.png)"]) {
      expect(splitCard(text)).toMatchObject({ title: "", description: text });
      expect(composeCard("", text)).toBe(text);
    }
  });

  it("adds pictures under the text, above the checklist", () => {
    expect(withPictures("", "![](a.png)")).toBe("![](a.png)");
    expect(withPictures("Why\n\n- [ ] one", "![](a.png)")).toBe("Why\n\n![](a.png)\n\n- [ ] one");
    expect(withPictures("- [ ] one", "![](a.png)")).toBe("![](a.png)\n- [ ] one");
  });

  it("shows a picture beside the title with the description, lines unmoved", () => {
    const parts = splitCard("Mockup ![](a.png)\n- [ ] one");
    expect(parts).toMatchObject({ title: "Mockup", description: "![](a.png)\n- [ ] one", offset: 0 });
    expect(composeCard(parts.title, parts.description, parts.gap)).toBe("Mockup\n![](a.png)\n- [ ] one");
  });

  it("formats a card as Markdown with its title as a heading and its checklist intact", () => {
    expect(cardMarkdown("Release\n\nWrite notes\n\n- [x] one\n- [ ] two")).toBe("# Release\n\nWrite notes\n\n- [x] one\n- [ ] two");
    expect(cardMarkdown("Mockup ![](a.png)\n- [ ] one")).toBe("# Mockup\n\n![](a.png)\n\n- [ ] one");
    expect(cardMarkdown("- [ ] step")).toBe("- [ ] step");
    expect(cardMarkdown("Solo")).toBe("# Solo");
  });

  it("takes the task list a description ends with as the checklist", () => {
    const list = splitChecklist("Why\n- [ ] not this one\nbecause\n\n- [x] one\n- [ ] two");
    expect(list).toMatchObject({ notes: "Why\n- [ ] not this one\nbecause", gap: 1 });
    expect(list.items.map((item) => [item.line, item.mark, item.text])).toEqual([[4, "x", "one"], [5, " ", "two"]]);
    expect(joinChecklist(list.notes, list.items, list.gap)).toBe("Why\n- [ ] not this one\nbecause\n\n- [x] one\n- [ ] two");
    expect(joinChecklist(list.notes, [], list.gap)).toBe("Why\n- [ ] not this one\nbecause");
  });

  it("sums up what the front shows", () => {
    expect(summarizeCard("Release ![](a%20b.png)\n- [x] one\n- [ ] two")).toEqual({
      title: "Release", cover: "a%20b.png", picture: "a%20b.png", notes: false, tasks: { done: 1, total: 2 },
    });
    expect(summarizeCard("Release\nSome detail").notes).toBe(true);
    expect(summarizeCard("Release\n```\n- [ ] code\n```").tasks.total).toBe(0);
  });
});
