import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { fetchWebPage, saveWebPages } from "./saveWebPage";
import type { PageNote } from "./webPage";

const text = "This paragraph is long enough to read as the text of an article, with commas, and with more than one sentence. ".repeat(3);
const page = (title: string, body = "") => `<title>${title}</title><article><h1>${title}</h1><p>${text}</p>${body}<p>${text}</p></article>`;

const site: Record<string, { url?: string; html: string }> = {
  "https://x.dev/a": { html: page("A", '<p>To <a href="/b">b</a>, <a href="/old-b">old b</a> and <a href="/gone">gone</a>.</p><p><img src="/ok.png" width="500" height="400"><img src="/bad.png" width="500" height="400"></p>') },
  "https://x.dev/b": { html: page("B", '<p>Back to <a href="/a">a</a>.</p>') },
  "https://x.dev/old-b": { url: "https://x.dev/b", html: page("B") },
};

let written: Record<string, string>;
beforeEach(() => {
  written = {};
  invoke.mockReset().mockImplementation(async (command: string, args: any) => {
    switch (command) {
      case "fetch_web_page":
        if (!site[args.url]) throw "The page was not found";
        return { url: site[args.url].url ?? args.url, html: site[args.url].html };
      case "plan_web_notes":
        return args.titles.map((t: string) => `${args.folder ? `${args.folder}/` : ""}${args.group ? "a/" : ""}${t.toLowerCase()}.md`);
      case "save_web_images":
        return args.urls.map((url: string) => (url.endsWith("ok.png") ? "a.png" : null));
      case "create_note_with":
        written[args.path] = args.content;
    }
  });
});

const link = "<https://x.dev/a>";
let at: string | null;
/** The note with the link, at `path`, as the store looks after it. */
const options = (path = "untitled.md") => {
  at = path;
  written[path] = link;
  const replace = async (to: string, before: string, note: PageNote) => {
    if (written[to] !== before) return false;
    written[to] = note.body;
    return true;
  };
  return {
    signal: new AbortController().signal,
    onProgress: vi.fn(),
    own: {
      path: () => at,
      keepsName: (p: string) => !p.endsWith("untitled.md"),
      holdsLink: async (p: string) => written[p] === link,
      move: async (from: string, to: string) => {
        written[to] = written[from];
        delete written[from];
        at = to;
        return true;
      },
      replace: (to: string, note: PageNote) => replace(to, link, note),
    },
    rewrite: async (to: string, before: PageNote, note: PageNote) => {
      // Notes made whole have their properties too.
      written[to] = written[to].replace(before.body, () => note.body);
    },
  };
};

it("turns an untitled note into the page, named after it, with the images it could get", async () => {
  const result = await saveWebPages(await fetchWebPage("https://x.dev/a"), [], { ...options("notes/untitled.md"), folder: "notes" });
  expect(result).toEqual({ path: "notes/a.md", inPlace: true, saved: 1, failed: [] });
  expect(Object.keys(written)).toEqual(["notes/a.md"]);
  expect(written["notes/a.md"]).toMatch(/^# A\n/);
  expect(written["notes/a.md"]).toContain("![](a.png)");
  expect(written["notes/a.md"]).toContain("![](https://x.dev/bad.png)");
  expect(written["notes/a.md"]).toContain("[b](https://x.dev/b)");
});

it("leaves a named note where it is, and links to it there", async () => {
  const first = await fetchWebPage("https://x.dev/a");
  const result = await saveWebPages(first, first.linked.article, options("mine.md"));
  expect(result).toMatchObject({ path: "mine.md", inPlace: true, saved: 2 });
  expect(Object.keys(written)).toEqual(["mine.md", "a/b.md"]);
  expect(written["mine.md"]).toContain("[b](a/b.md)");
  expect(written["a/b.md"]).toContain("[a](../mine.md)");
});

it("leaves a note alone that was changed meanwhile, and makes a new one", async () => {
  const opts = options();
  written["untitled.md"] += "\n\nmy own words";
  const result = await saveWebPages(await fetchWebPage("https://x.dev/a"), [], opts);
  expect(result).toMatchObject({ path: "a.md", inPlace: false, saved: 1 });
  expect(written["untitled.md"]).toContain("my own words");
  expect(written["a.md"]).toMatch(/^---\nsource: "https:\/\/x\.dev\/a"/);
});

it("saves linked pages together, once each, and says which it couldn't", async () => {
  const first = await fetchWebPage("https://x.dev/a");
  const result = await saveWebPages(first, first.linked.article, options());
  expect(result).toMatchObject({ path: "a/a.md", saved: 2, failed: [{ url: "https://x.dev/gone" }] });
  expect(Object.keys(written)).toEqual(["a/a.md", "a/b.md"]);
  expect(written["a/a.md"]).toContain("To [b](b.md), [old b](b.md) and [gone](https://x.dev/gone)");
  expect(written["a/b.md"]).toContain("[a](a.md)");
});

it("writes nothing when stopped while reading", async () => {
  const first = await fetchWebPage("https://x.dev/a");
  const stop = new AbortController();
  const result = await saveWebPages(first, first.linked.article, { ...options(), signal: stop.signal, onProgress: () => stop.abort() });
  expect(result).toMatchObject({ path: null, saved: 0 });
  expect(written).toEqual({ "untitled.md": link });
});

it("links to the web again for pages that weren't saved when stopped", async () => {
  const first = await fetchWebPage("https://x.dev/a");
  const stop = new AbortController();
  const result = await saveWebPages(first, first.linked.article, { ...options(), signal: stop.signal, onProgress: (p) => p.step === "saving" && p.done === 1 && stop.abort() });
  expect(result).toMatchObject({ path: "a/a.md", saved: 1 });
  expect(Object.keys(written)).toEqual(["a/a.md"]);
  expect(written["a/a.md"]).toContain("[b](https://x.dev/b)");
});

it("says so when a page has no article", async () => {
  site["https://x.dev/app"] = { html: '<div id="root"></div>' };
  await expect(fetchWebPage("https://x.dev/app")).rejects.toMatch(/No article/);
});
