import { describe, expect, it } from "vitest";
import { coverAt, ownTitle, picturesIn, toggleCover, toggleCoverIn, withoutPicture } from "./covers";
import { summarizeCard } from "./parts";

describe("a card's cover", () => {
  it("is the first picture, the one marked, or none", () => {
    expect(coverAt([])).toBe(-1);
    expect(coverAt([null, "A view"])).toBe(0);
    expect(coverAt([null, "cover"])).toBe(1);
    expect(coverAt([null, "no-cover"])).toBe(-1);
    expect(coverAt(["no-cover", "A view | cover"])).toBe(1);
    // Words that only end like it.
    expect(coverAt([null, "Book cover"])).toBe(0);
  });

  it("is chosen and taken away again, keeping titles", () => {
    expect(toggleCover([null, "A view"], 1)).toEqual(["", "A view | cover"]);
    expect(toggleCover(["", "A view | cover"], 1)).toEqual(["", "A view | no-cover"]);
    expect(toggleCover(["", "A view | no-cover"], 0)).toEqual(["", "A view"]);
    expect(ownTitle("A view | cover")).toBe("A view");
    expect(ownTitle("cover")).toBe("");
  });

  it("is written in the picture's title, and nothing else changes", () => {
    const text = 'Title\n\n`![](code.png)` and ![a \\[b\\]](my%20one.png)\n![two](<two one.png> "Say \\"hi\\"")\n\n- [ ] ![](three_(1).png)';
    expect(picturesIn(text).map((picture) => picture.src)).toEqual(["my%20one.png", "two%20one.png", "three_(1).png"]);
    const second = toggleCoverIn(text, 1);
    expect(second).toBe(text.replace('"Say \\"hi\\""', '"Say \\"hi\\" | cover"'));
    expect(summarizeCard(second).cover).toBe("two%20one.png");
    const third = toggleCoverIn(second, 2);
    expect(third).toBe(text.replace("three_(1).png)", 'three_(1).png "cover")'));
    expect(toggleCoverIn(third, 0)).toBe(text);
    const none = toggleCoverIn(text, 0);
    expect(none).toContain('![a \\[b\\]](my%20one.png "no-cover")');
    expect(summarizeCard(none)).toMatchObject({ cover: null, picture: "my%20one.png" });
  });
});

it("takes a picture out with the line, spaces and link it leaves empty", () => {
  expect(withoutPicture("T\n![](a.png)", 0)).toBe("T");
  expect(withoutPicture("T\nWhy\n\n![](a.png)\n\nMore", 0)).toBe("T\nWhy\n\nMore");
  expect(withoutPicture("T\nWhy\n![](a.png)\nMore", 0)).toBe("T\nWhy\nMore");
  expect(withoutPicture("T\n\n![](a.png) ![](b.png)", 0)).toBe("T\n\n![](b.png)");
  expect(withoutPicture("T\n\n![](a.png) ![](b.png)", 1)).toBe("T\n\n![](a.png)");
  expect(withoutPicture("T\nsee ![](a.png) here", 0)).toBe("T\nsee here");
  expect(withoutPicture("T\n[![](a.png)](https://x.y/a_(1)) end", 0)).toBe("T\nend");
  expect(withoutPicture("T\n  - ![](a.png) in a list", 0)).toBe("T\n  - in a list");
  expect(withoutPicture("T ![][ref]\n\n[ref]: a.png", 0)).toBe("T ![][ref]\n\n[ref]: a.png");
});

it("does all of it for embedded pictures, which say it before their size", () => {
  const text = "Title ![[a b.png]]\n![[c.png|A view|200]]\n![](d.png)\n`![[no.png]]`\n\n| h |\n| --- |\n| ![[e.png\\|50]] |";
  expect(picturesIn(text).map((picture) => picture.src)).toEqual(["[[a b.png]]", "[[c.png|A view|200]]", "d.png", "[[e.png|50]]"]);
  expect(summarizeCard(text)).toMatchObject({ title: "Title", cover: "[[a b.png]]" });
  const second = toggleCoverIn(text, 1);
  expect(second).toBe(text.replace("A view|200", "A view|cover|200"));
  expect(summarizeCard(second).cover).toBe("[[c.png|A view|cover|200]]");
  expect(toggleCoverIn(second, 0)).toBe(text);
  expect(toggleCoverIn(text, 0)).toBe(text.replace("a b.png", "a b.png|no-cover"));
  expect(toggleCoverIn(second, 3)).toBe(text.replace("e.png", "e.png\\|cover"));
  expect(withoutPicture(text, 1)).toBe(text.replace("![[c.png|A view|200]]\n", ""));
  // A card with nothing else has no title.
  expect(summarizeCard("![[a.png]]")).toMatchObject({ title: "", cover: "[[a.png]]", notes: false });
  expect(summarizeCard("![[Plan]]")).toMatchObject({ title: "![[Plan]]", cover: null });
});
