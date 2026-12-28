import { beforeAll, describe, expect, it } from "vitest";
import { hasText, loadConverter, pageImages, pageKey, noteSource, pageNote, readWebPage, type Converter, type WebPage } from "./webPage";

let converter: Converter;
beforeAll(async () => {
  converter = await loadConverter();
});

const words = "This paragraph is long enough to read as the text of an article, with commas, and with more than one sentence. It goes on for a while so that it counts. ";
const lesson = (n: number, body: string) => `<!doctype html><html><head><title>Lesson ${n} | Course</title>
  <meta name="author" content='Ada "L"'><meta property="article:published_time" content="2024-03-0${n}T10:00:00Z"></head><body>
  <header><a href="/about">About</a></header>
  <nav class="sidebar"><a href="/course/one.html">Lesson 1</a><a href="/course/two.html?utm_source=x">Lesson 2</a><a href="/course/three">Lesson 3</a><a href="/other">Other</a><a href="/course/print.html">Print</a><a href="/course/Talk:One">Talk</a></nav>
  <main><article><h1>Lesson ${n}</h1>${body}</article></main>
  <footer><a href="/course/legal">Legal</a></footer></body></html>`;

const one = lesson(1, `
  <p>${words}See <a href="#setup">set up</a>, <a href="#deep">deep</a>, <a href="#note">note</a>, <a href="#top">top</a>.</p>
  <h2 id="setup">Set up <a class="anchor" href="#setup">#</a></h2><p>${words}<img src="/i/a.png" srcset="/i/a.png 1x, /i/a@2x.png 2x" width="600" height="400" alt="A"></p>
  <section id="deep"><h2>Set up</h2><p id="note">${words}</p></section>
  <a name="top"></a><h2>Next</h2><p>${words}Read <a href="two.html#more">more in two</a>, <a href="/course/two.html">two</a>, <a href="/course/three#x">three</a>, <a href="https://else.dev/">elsewhere</a> and <a href="/files/x.pdf">a file</a>.</p>
  <pre><code class="language-python">def f(x):\n    return x</code></pre>
  <iframe src="https://www.youtube.com/embed/abc123" title="A talk"></iframe><p>${words}</p>`);
const two = lesson(2, `<p>${words}</p><h2 id="more">More *stuff*</h2><p>${words}Back to <a href="./one.html">one</a>.</p>`);

const read = (html: string, url: string) => readWebPage(converter, html, url);
const write = (page: WebPage, path: string, others: [WebPage, string][] = [], images = new Map<string, string>()) =>
  noteSource(pageNote(converter, page, path, { notes: new Map([[page, path] as [WebPage, string], ...others].map(([p, at]) => [pageKey(p.url), { page: p, path: at }])) }, images));

describe("pageKey", () => {
  it("is the same for the ways one page is linked", () => {
    const key = pageKey("https://x.dev/a/");
    for (const url of ["http://x.dev/a", "https://x.dev/a/index.html", "https://x.dev/a?utm_source=n#s"]) expect(pageKey(url)).toBe(key);
    expect(pageKey("https://x.dev/a?p=2")).not.toBe(key);
  });
});

describe("readWebPage", () => {
  it("takes the article, what it says about itself, and its images at their best", () => {
    const page = read(one, "https://x.dev/course/one.html");
    expect(page).toMatchObject({ title: "Lesson 1", author: 'Ada "L"', published: "2024-03-01" });
    expect(page.content.textContent).not.toMatch(/Legal|About|Lesson 3/);
    expect(pageImages(page)).toEqual(["https://x.dev/i/a@2x.png"]);
  });

  it("lists the site's other pages: the article's links, then the menu's pages beside this one", () => {
    const { linked } = read(one, "https://x.dev/course/one.html");
    expect(linked.article).toEqual([
      { url: "https://x.dev/course/two.html", text: "more in two" },
      { url: "https://x.dev/course/three", text: "three" },
    ]);
    expect(linked.nearby).toEqual([]);
    const menu = read(two, "https://x.dev/course/two.html").linked;
    expect(menu.article.map((l) => l.text)).toEqual(["one"]);
    expect(menu.nearby.map((l) => l.text)).toEqual(["Lesson 3"]);
  });

  it("names the article, not the site, and doesn't show the name twice", () => {
    const named = (title: string, heading: string, body = "") =>
      read(`<title>${title}</title><h1>The Site</h1><main><h2>${heading}</h2><p>${words}</p>${body}<p>${words}</p></main>`, "https://x.dev/p");
    const page = named("What is Ownership? - The Site", "What Is Ownership?", '<p><a href="#o">up</a></p>');
    expect(page.title.toLowerCase()).toBe("what is ownership?");
    expect(page.content.querySelector("h2")).toBeNull();
    // A first section that only begins like the title is a section.
    expect(named("Introduction to X - The Site", "Introduction").content.querySelector("h2")?.textContent).toBe("Introduction");
  });

  it("leaves out what is only for screen readers, and an author the page doesn't name", () => {
    const page = read(`<title>T</title><article><h1>T</h1><p>By carefully reading. ${words}</p><h2 id="s"><a href="#s">Link to this heading</a>Start</h2><p>${words}<a href="#s">s</a></p></article>`, "https://x.dev/p");
    expect(page.content.querySelector("h2")?.textContent).toBe("Start");
    expect(page.author).toBe("");
    expect(write(page, "p.md")).toContain("[s](#start)");
  });

  describe("a table of contents", () => {
    const list = (tag = "ol") => `<${tag}><li><a href="#1-first-steps">First</a></li><li><a href="#2-it-s-next">Next</a><ul><li><a href="#deeper">Deeper</a></li></ul></li></${tag}>`;
    // No ids on the headings, as some sites have it.
    const sections = `<h2>1. First steps</h2><p>${words}</p><h2>2. It's next</h2><p>${words}</p><h3>Deeper</h3><p>${words}</p>`;
    const save = (body: string) => write(read(`<title>T</title>${body}`, "https://x.dev/p"), "p.md");
    const links = "1. [First](#1-first-steps)\n2. [Next](#2-its-next)";

    it("stays when it is part of the article, under its heading", () => {
      const markdown = save(`<article><h1>T</h1><p>${words}</p><h2>Table of Contents</h2>${list()}<hr>${sections}</article>`);
      expect(markdown).toContain(`## Table of Contents\n\n${links}`);
      expect(markdown).toContain("[Deeper](#deeper)");
      expect(markdown.match(/Table of Contents/g)).toHaveLength(1);
      expect(markdown.indexOf("[First]")).toBeLessThan(markdown.indexOf("## 1\\. First steps"));
    });

    it("stays when it is in a box of its own", () => {
      const markdown = save(`<article><h1>T</h1><p>${words}</p><details class="toc"><summary>Contents</summary><div>${list()}</div></details>${sections}</article>`);
      expect(markdown).toContain(`**Contents**\n\n${links}`);
    });

    it("stays when it is between the title and the text", () => {
      const markdown = save(`<main><header><h1>T</h1></header><div class="toc"><details><summary>Table of Contents</summary><div><ul>${list("ul")}</ul></div></details></div><div class="post-content"><p>${words}</p>${sections}</div></main>`);
      expect(markdown).toMatch(/# T\n\n\*\*Table of Contents\*\*\n\n- /);
      expect(markdown.match(/\[First\]/g)).toHaveLength(1);
    });

    it("goes when it is the site's, beside the article or after it", () => {
      for (const body of [
        `<aside><h2>On this page</h2>${list("ul")}</aside><article><h1>T</h1><p>${words}</p>${sections}</article>`,
        `<article><h1>T</h1><p>${words}</p>${sections}</article><div class="sidebar"><h2>On this page</h2>${list("ul")}</div>`,
      ]) {
        expect(save(body)).not.toMatch(/\[First\]|glade-contents|On this page/);
      }
    });
  });

  describe("images side by side", () => {
    const image = (name: string, more = "") => `<img src="/i/${name}.jpg" width="800" height="600" alt="${name}" ${more}>`;
    const save = (body: string) =>
      write(read(`<title>T</title><article><h1>T</h1><p>${words}</p><p>${words}</p>${body}<p>${words}</p><p>${words}</p></article>`, "https://x.dev/p"), "p.md")
        .split("\n\n")
        .filter((block) => !block.startsWith("---") && block !== "# T" && block.trim() !== words.trim())
        .join("\n\n")
        .replace(/https:\/\/x\.dev\/i\//g, "");
    const grid = "![a](a.jpg)\n![b](b.jpg)\n![c](c.jpg)";
    const all = image("a") + image("b") + image("c");

    it("become a grid, however the page sets them so", () => {
      expect(save(`<div style="display: flex">${all}</div>`)).toBe(grid);
      expect(save(`<div class="row"><div class="col">${image("a")}</div><div class="col">${image("b")}</div><div class="col">${image("c")}</div></div>`)).toBe(grid);
      expect(save(`<p>${all}</p>`)).toBe(grid);
    });

    it("keep their captions below, numbered when every image has one", () => {
      const figure = (name: string, caption = "") => `<figure class="wp-block-image">${image(name)}${caption && `<figcaption>${caption}</figcaption>`}</figure>`;
      const gallery = (...figures: string[]) => save(`<figure class="wp-block-gallery">${figures.join("")}<figcaption>All of them</figcaption></figure>`);
      expect(gallery(figure("a", "One"), figure("b", "<em>Two</em>"), figure("c", 'See <a href="https://y.dev/">y</a>'))).toBe(
        `${grid}\n\n1. One\n2. *Two*\n3. See [y](https://y.dev/)\n\nAll of them`,
      );
      expect(gallery(figure("a", "One"), figure("b"), figure("c", "Three"))).toBe(`${grid}\n\nOne · Three\n\nAll of them`);
    });

    it("stay when they link to larger copies of themselves", () => {
      const item = (name: string) => `<li class="blocks-gallery-item"><figure><a href="/i/${name}-full.jpg">${image(name)}</a></figure></li>`;
      expect(save(`<ul class="wp-block-gallery columns-3">${item("a")}${item("b")}${item("c")}</ul>`)).toBe(grid);
    });

    it("are listed once when a carousel repeats them", () => {
      expect(save(`<div class="carousel"><div>${image("a")}</div><div>${image("b")}</div><div>${image("c")}</div><div>${image("a")}</div><button>Next</button></div>`)).toBe(grid);
    });

    it("are no grid when they are under each other, or when there is text with them", () => {
      expect(save(`<div>${image("a")}</div><div>${image("b")}</div>`)).toBe("![a](a.jpg)\n\n![b](b.jpg)");
      expect(save(`<div class="flex flex-col"><p>${image("a")}</p><p>${image("b")}</p></div>`)).toBe("![a](a.jpg)\n\n![b](b.jpg)");
      const cards = save(`<div class="row"><div><p>${image("a")}</p><p>About a, which is described here.</p></div><div><p>${image("b")}</p><p>About b, which is described here.</p></div></div>`);
      expect(cards).toMatch(/a\.jpg\)\n\nAbout a[^]*b\.jpg\)\n\nAbout b/);
    });
  });

  it("takes the page's one main heading as the title, when its name is worded differently", () => {
    const page = read(`<title>Learning to Rank (2025): A Guide | Ada, consultant</title><h1>Learning to Rank: A 2025 Guide</h1><article><h1>Learning to Rank: A 2025 Guide</h1><p>${words}</p></article>`, "https://x.dev/p");
    expect(page.title).toBe("Learning to Rank: A 2025 Guide");
    expect(write(page, "p.md").match(/A 2025 Guide/g)).toHaveLength(1);
  });

  it("leaves the author's name and what follows it out of the title", () => {
    const page = read(`<title>Nodes | Topics (2024) | Ada L · Consultant for startups</title><meta name="author" content="Ada L"><h1>Something else entirely</h1><article><p>${words}</p></article>`, "https://x.dev/p");
    expect(page.title).toBe("Nodes | Topics (2024)");
  });

  it("has no text to save when the page needs scripts to show it", () => {
    expect(hasText(read('<html><body><div id="root"></div><script>x</script></body></html>', "https://x.dev/"))).toBe(false);
  });
});

describe("pageNote", () => {
  it("keeps section links working in the note", () => {
    const markdown = write(read(one, "https://x.dev/course/one.html"), "one.md");
    expect(markdown).toMatch(/^---\nsource: "https:\/\/x\.dev\/course\/one\.html"\nauthor: "Ada \\"L\\""\npublished: 2024-03-01\n---\n\n# Lesson 1\n\n/);
    expect(markdown).toContain("[set up](#set-up)");
    expect(markdown).toContain("[deep](#set-up-1)");
    expect(markdown).toContain("[top](#next)");
    // No heading there, so it is only on the web.
    expect(markdown).toContain("[note](https://x.dev/course/one.html#note)");
    expect(markdown).toContain("```python\ndef f(x):\n    return x\n```");
    expect(markdown).toContain("[A talk](https://www.youtube.com/watch?v=abc123)");
    expect(markdown).not.toContain("glade.invalid");
  });

  it("links pages saved together to each other, and the rest to the web", () => {
    const [a, b] = [read(one, "https://x.dev/course/one.html"), read(two, "https://x.dev/course/two.html")];
    const markdown = write(a, "course/lesson 1.md", [[b, "course/lesson 2.md"]], new Map([["https://x.dev/i/a@2x.png", "img/lesson%201.png"]]));
    expect(markdown).toContain("[more in two](lesson%202.md#more-stuff)");
    expect(markdown).toContain("[two](lesson%202.md)");
    expect(markdown).toContain("[three](https://x.dev/course/three#x)");
    expect(markdown).toContain("![A](img/lesson%201.png)");
    expect(write(b, "course/lesson 2.md", [[a, "course/lesson 1.md"]])).toContain("[one](lesson%201.md)");
  });
});
