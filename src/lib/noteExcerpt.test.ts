import { expect, it } from "vitest";
import { loadMath } from "./renderMath";
import { renderExcerpt } from "./noteExcerpt";

const dom = (source: string, path?: string) => {
  const el = document.createElement("div");
  el.innerHTML = renderExcerpt(source, path);
  return el;
};

it("shows formatting instead of markdown, without the title", () => {
  const el = dom("# Title\n\nSome **bold**, ~~old~~ and [[specs|the specs]].\n\n- [x] Done\n- [ ] To do\n\n| a | b |\n|---|---|\n| 1 | 2 |");
  expect(el.querySelector("h1")).toBeNull();
  expect(el.querySelector("p")!.textContent).toBe("Some bold, old and the specs.");
  expect(el.querySelectorAll(".task-box")).toHaveLength(2);
  expect(el.querySelectorAll(".task-box[data-checked]")).toHaveLength(1);
  expect(el.querySelector("ul")!.textContent).not.toContain("[");
  expect(el.querySelectorAll("td")).toHaveLength(2);
});

it("is inert", () => {
  const el = dom('[x](https://a.b) <b onclick="x()">hi</b><br>there\n\n<!-- hidden -->\n\n<div onclick="x()"><script>bad()</script>Block</div>\n\n![far](https://a.b/c.png)', "a.md");
  expect(el.querySelector("a, script, img, [onclick]")).toBeNull();
  expect(el.textContent).not.toMatch(/hidden|bad|</);
  expect(el.textContent).toContain("Block");
  expect(el.textContent).toContain("far");
});

it("renders formulas once KaTeX is loaded", async () => {
  expect(dom("$x^2$").querySelector("[data-math] code")!.textContent).toBe("x^2");
  await loadMath();
  expect(dom("$x^2$").querySelector("[data-math] .katex")).not.toBeNull();
});
