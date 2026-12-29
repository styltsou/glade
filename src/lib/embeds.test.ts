import MarkdownIt from "markdown-it";
import { expect, it } from "vitest";
import { embedOf, parseEmbeds, withLabel } from "./embeds";

it("reads the file, the label and the size", () => {
  expect(embedOf("[[Pasted image 1.png]]")).toEqual({ target: "Pasted image 1.png", label: "", size: null, width: null });
  expect(embedOf("[[files/a.PNG#center|A view|200x100]]")).toEqual({ target: "files/a.PNG", label: "A view", size: "200x100", width: 200 });
  expect(embedOf("[[a.webp|300]]")).toMatchObject({ label: "", width: 300 });
  for (const other of ["[[Plan]]", "[[Plan.md]]", "[[a.pdf]]", "[[.png]]", "a.png", "", null, "[[a.png]] [[b.png]]"]) expect(embedOf(other)).toBeNull();
});

it("changes only the label", () => {
  expect(withLabel("[[a.png|200]]", "cover")).toBe("[[a.png|cover|200]]");
  expect(withLabel("[[a.png|A view|200]]", "")).toBe("[[a.png|200]]");
  expect(withLabel("[[a.png#x|cover]]", "")).toBe("[[a.png#x]]");
});

it("reads embedded pictures as images, and leaves the rest as text", () => {
  const md = new MarkdownIt();
  parseEmbeds(md);
  const images = (source: string) => md.parse(source, {}).flatMap((token) => token.children ?? []).filter((token) => token.type === "image").map((token) => token.attrGet("src"));
  expect(images("a ![[a b.png|200]] ![[é&\".png]]")).toEqual(["[[a b.png|200]]", '[[é&".png]]']);
  expect(images("| a |\n|---|\n| ![[a.png\\|200]] |")).toEqual(["[[a.png|200]]"]);
  expect(images("[![[a.png]]](https://x.y)")).toEqual(["[[a.png]]"]);
  for (const text of ["![[Plan]]", "`![[a.png]]`", "\\![[a.png]]", "![[a.png", "[[a.png]]"]) expect(images(text)).toEqual([]);
  expect(images("![[a.png]](b.png)")).not.toContain("[[a.png]]");
  expect(md.render("![[a.png|A \"view\"]]")).toBe('<p><img src="[[a.png|A &quot;view&quot;]]" alt="A &quot;view&quot;"></p>\n');
});
