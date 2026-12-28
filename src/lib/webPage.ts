import type { default as DefuddleClass, createMarkdownContent } from "defuddle/full";
import { findSection, headingSlugs, looseKey } from "./headingAnchors";
import { relativeLink } from "./links";

/** Loaded only when a page is saved: it is large, and most sessions never need it. */
export interface Converter {
  Defuddle: typeof DefuddleClass;
  createMarkdownContent: typeof createMarkdownContent;
}

export async function loadConverter(): Promise<Converter> {
  const module = await import("defuddle/full");
  // A CommonJS bundle: depending on who loads it, its exports are on the module or on `default`.
  const inner = module.default as unknown as { default?: typeof DefuddleClass; createMarkdownContent?: typeof createMarkdownContent };
  return {
    Defuddle: inner.default ?? module.default,
    createMarkdownContent: module.createMarkdownContent ?? inner.createMarkdownContent!,
  };
}

export interface PageLink {
  url: string;
  text: string;
}

export interface WebPage {
  url: string;
  title: string;
  author: string;
  /** `2024-03-01`, or empty. */
  published: string;
  /** The article alone, with every address in it absolute. */
  content: HTMLElement;
  /**
   * Which heading each `#id` of the page belongs to: its text, and how many of the same came
   * before it. Null for an id that is somewhere else, such as on a figure.
   */
  sections: Map<string, { key: string; repeat: number } | null>;
  /** Other pages of the same site this one links to. */
  linked: { article: PageLink[]; nearby: PageLink[] };
}

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/** Query parameters that only say where a visitor came from. */
const TRACKING = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i;

/** The same page can be linked in several ways; this is what they have in common. */
export function pageKey(address: string): string {
  const url = new URL(address);
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  const path = url.pathname.replace(/\/index\.(html?|php)$/i, "/").replace(/\/+$/, "");
  return `${url.host}${path}${url.search}`;
}

const parseUrl = (href: string, base: string): URL | null => {
  try {
    const url = new URL(href, base);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
};

/** The sharpest picture an `<img>` offers. */
function bestImage(img: Element): string {
  const candidates = (img.getAttribute("srcset") ?? img.getAttribute("data-srcset") ?? "")
    // Addresses may hold commas themselves; a candidate ends at its size.
    .match(/\S+\s+[\d.]+[wx](?=\s*(?:,|$))/g)
    ?.map((candidate) => {
      const [, address, size] = /^,?(\S+)\s+([\d.]+)[wx]$/.exec(candidate.trim())!;
      return { address, size: Number(size) };
    })
    .sort((a, b) => b.size - a.size);
  return candidates?.[0]?.address ?? img.getAttribute("src") ?? "";
}

const decodeFragment = (id: string) => {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
};

/** Headings end in "#" or "¶" links on many sites; those are not part of their text. */
const headingKey = (heading: Element) => looseKey(heading.textContent ?? "");

function findSections(doc: Document): WebPage["sections"] {
  const headings = [...doc.querySelectorAll(HEADINGS)].filter(headingKey);
  const place = new Map<Element, { key: string; repeat: number }>();
  const seen = new Map<string, number>();
  for (const heading of headings) {
    const key = headingKey(heading);
    const repeat = seen.get(key) ?? 0;
    seen.set(key, repeat + 1);
    place.set(heading, { key, repeat });
  }

  const sections: WebPage["sections"] = new Map();
  for (const el of doc.querySelectorAll("[id], a[name]")) {
    let heading = el.closest(HEADINGS);
    if (!heading) {
      // A section wrapped around its heading, which comes before the rest of its text.
      const inside = el.querySelector(HEADINGS);
      if (inside && place.has(inside)) {
        const before = doc.createRange();
        before.setStart(el, 0);
        before.setEndBefore(inside);
        if (!before.toString().trim()) heading = inside;
      } else if (!el.textContent?.trim()) {
        // An empty anchor right above a heading.
        const next = el.nextElementSibling ?? el.parentElement?.nextElementSibling;
        if (next?.matches(HEADINGS)) heading = next;
      }
    }
    const at = (heading && place.get(heading)) || null;
    for (const id of [el.getAttribute("id"), el.getAttribute("name")]) if (id && !sections.has(id)) sections.set(id, at);
  }
  return sections;
}

const CONTENTS_LABEL = /^(?:table of )?contents$|^toc$|^on this page$|^in this (?:article|guide|post|page)$/i;
const isContentsLabel = (el: Element | null | undefined) => !!el && CONTENTS_LABEL.test(clean(el.textContent).replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ""));

/**
 * The article's own table of contents, which the extraction takes for a site menu and drops.
 * Puts a line of text in its place, to find that again in what was extracted. Returns what
 * to put back for each such line.
 */
function setContentsAside(doc: Document, address: string, sections: WebPage["sections"]): Map<string, Element[]> {
  const page = `${address.split("#")[0]}#`;
  const headings = [...doc.querySelectorAll(HEADINGS)].filter(headingKey);
  const texts = headings.map((h) => h.textContent ?? "");
  const targetKey = (link: Element): string | null => {
    const href = link.getAttribute("href") ?? "";
    if (!href.startsWith(page)) return null;
    const id = decodeFragment(href.slice(page.length));
    if (sections.has(id)) return sections.get(id)?.key ?? null;
    const at = findSection(texts, id);
    return at < 0 ? null : looseKey(texts[at]);
  };

  const aside = new Map<string, Element[]>();
  for (const list of doc.querySelectorAll("ul, ol")) {
    if (!list.isConnected || list.closest("aside, header, footer, [role=complementary]")) continue;
    const links = [...list.querySelectorAll("a[href]")];
    if (links.length < 3) continue;
    const targets = links.map(targetKey).filter((key) => key !== null);
    const linkText = links.reduce((n, link) => n + looseKey(link.textContent ?? "").length, 0);
    const listText = looseKey(list.textContent ?? "").length;
    if (targets.length < links.length * 0.8 || linkText < listText * 0.6) continue;
    // Right above the sections it lists, not in a menu before the title or after the text.
    const next = headings.find((h) => list.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!next || !targets.includes(headingKey(next))) continue;

    // The box around it, if that holds nothing but the list and its label.
    let box: Element = list;
    let label: Element | null = null;
    for (let parent = box.parentElement; parent && !parent.matches("body, main, article"); parent = box.parentElement) {
      const others = [...parent.children].filter((el) => el !== box && clean(el.textContent));
      if (others.length > 1 || (others[0] && !isContentsLabel(others[0]))) break;
      label = others[0] ?? label;
      box = parent;
    }
    if (!label && isContentsLabel(box.previousElementSibling)) label = box.previousElementSibling;

    const kept: Element[] = [list.cloneNode(true) as Element];
    if (label) {
      const name = doc.createElement(label.matches(HEADINGS) ? label.localName : "p");
      const text = name.localName === "p" ? name.appendChild(doc.createElement("strong")) : name;
      text.textContent = clean(label.textContent);
      kept.unshift(name);
    }
    const mark = `glade-contents-${aside.size}`;
    const line = doc.createElement("p");
    line.textContent = mark;
    if (label && !box.contains(label)) label.remove();
    box.replaceWith(line);
    aside.set(mark, kept);
  }
  return aside;
}

/** Exchanges the lines for what they stand for. Returns what had no line left. */
function putBack(content: HTMLElement, aside: Map<string, Element[]>): Map<string, Element[]> {
  const left = new Map(aside);
  for (const line of content.querySelectorAll("p")) {
    const mark = clean(line.textContent);
    const kept = left.get(mark);
    if (!kept) continue;
    line.replaceWith(...kept.map((el) => content.ownerDocument.importNode(el, true)));
    left.delete(mark);
  }
  return left;
}

function putContentsBack(content: HTMLElement, aside: Map<string, Element[]>) {
  const left = putBack(content, aside);
  // One between the title and the element that holds the text: it was above it all.
  const [above] = left.values();
  if (above && left.size === aside.size) content.prepend(...above.map((el) => content.ownerDocument.importNode(el, true)));
}

/** Names sites give to what sets images side by side. */
const SIDE_BY_SIDE = /(?:^|[-_\s])(?:gallery|galleries|row|columns|cols|grid|flex|carousel|slider|slideshow|swiper|masonry|mosaic|collage|tiles|multiimageinner|side-by-side)(?=$|[-_\s\d])/i;
const ON_TOP = /flex-col|is-vertical|flex-direction:\s*column/i;
const CAPTION = 'figcaption, [class*="caption" i], .gallerytext';
const IMAGE_FILE = /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?)$/i;

const isSideBySide = (el: Element) => {
  const names = `${el.getAttribute("class") ?? ""} `;
  const style = el.getAttribute("style") ?? "";
  if (ON_TOP.test(names) || ON_TOP.test(style)) return false;
  return el.localName === "figure" || SIDE_BY_SIDE.test(names) || /display:\s*(?:inline-)?(?:flex|grid)/i.test(style);
};

/** The images of a gallery, or null for anything that holds more than images and their captions. */
function galleryImages(box: Element, page: string): HTMLImageElement[] | null {
  const seen = new Set<string>();
  const images = [...box.querySelectorAll("img")].filter((img) => {
    const src = img.getAttribute("src") ?? "";
    // Lazy loading leaves empty images, and carousels repeat theirs.
    if (!/^https?:/i.test(src) || seen.has(src)) return false;
    seen.add(src);
    return true;
  });
  if (images.length < 2 || box.querySelector("video, audio, iframe, embed, object, table, pre")) return null;
  // Rows of icons and badges.
  if (images.every((img) => Number(img.getAttribute("height") ?? NaN) < 60 || Number(img.getAttribute("width") ?? NaN) < 60)) return null;
  // Images may link to a larger copy of themselves. Linked elsewhere, the link is what matters.
  for (const img of images) {
    const link = img.closest("a[href]");
    if (!link || link.matches('[rel~="attachment"]')) continue;
    const url = parseUrl(link.getAttribute("href")!, page);
    if (url && !IMAGE_FILE.test(url.pathname) && !url.searchParams.has("attachment_id") && url.href.split("#")[0] !== page) return null;
  }
  const rest = box.cloneNode(true) as Element;
  for (const el of rest.querySelectorAll(`${CAPTION}, script, style, noscript, button, [role="button"]`)) if (!el.querySelector("img") || el.localName === "noscript") el.remove();
  return clean(rest.textContent) || [...rest.querySelectorAll("br")].length ? null : images;
}

/** A caption's text with its links and emphasis, on one line. */
function captionText(doc: Document, ...captions: Element[]): HTMLElement | null {
  const line = doc.createElement("p");
  for (const caption of captions) line.append(" ", ...(caption.cloneNode(true) as Element).childNodes);
  // Footnote marks would lead to notes that the extraction has numbered anew.
  for (const el of line.querySelectorAll('script, style, button, sup[class*="reference"]')) el.remove();
  for (const el of line.querySelectorAll("p, div, ul, ol, li, br, h1, h2, h3, h4, h5, h6")) el.replaceWith(" ", ...el.childNodes, " ");
  return clean(line.textContent) ? line : null;
}

/**
 * Galleries, and images set side by side. The extraction drops those that link to larger
 * copies, and puts the others under each other. Leaves a line of text in their place, like
 * `setContentsAside`. What goes back is one paragraph of images, which is a grid in a note,
 * and the captions below it: numbered when every image has one.
 */
function setGalleriesAside(doc: Document, address: string): Map<string, Element[]> {
  const aside = new Map<string, Element[]>();
  for (const box of doc.querySelectorAll("figure, [class], [style]")) {
    if (!box.isConnected || !isSideBySide(box) || box.closest("body, table, aside, header, footer, nav, a, p, h1, h2, h3, h4, h5, h6") !== doc.body) continue;
    const images = galleryImages(box, address.split("#")[0]);
    if (!images) continue;

    const texts = [...box.querySelectorAll(CAPTION)].filter((el) => !el.querySelector("img"));
    const left = new Set(texts.filter((el) => !texts.some((other) => other !== el && other.contains(el))));
    const own = images.map((img) => {
      // All around this image that isn't around another one.
      let item: Element = img;
      while (item.parentElement !== box && !images.some((other) => other !== img && item.parentElement!.contains(other))) item = item.parentElement!;
      const captions = [...left].filter((el) => item.contains(el));
      for (const el of captions) left.delete(el);
      return captionText(doc, ...captions);
    });
    // Captions of the whole gallery, or of several images in it.
    const about = (before: boolean) =>
      [...left].filter((el) => !!(el.compareDocumentPosition(images[0]) & Node.DOCUMENT_POSITION_FOLLOWING) === before).map((el) => captionText(doc, el));

    const grid = doc.createElement("p");
    images.forEach((img, i) => {
      const copy = doc.createElement("img");
      copy.src = img.getAttribute("src")!;
      copy.alt = clean(img.getAttribute("alt")) || clean(own[i]?.textContent).replace(/[[\]]/g, "");
      grid.append(copy, " ");
    });
    const said = own.filter((line) => line !== null);
    const captions = doc.createElement(said.length === images.length ? "ol" : "p");
    said.forEach((line, i) => {
      if (captions.localName === "ol") captions.appendChild(doc.createElement("li")).append(...line.childNodes);
      else captions.append(i ? " · " : "", ...line.childNodes);
    });
    const kept = [...about(true), grid, said.length ? captions : null, ...about(false)].filter((el) => el !== null);

    const mark = `glade-gallery-${aside.size}`;
    const line = doc.createElement("p");
    line.textContent = mark;
    box.replaceWith(line);
    aside.set(mark, kept);
  }
  // Other images, each in a box of its own, are under each other. The extraction would put them on one line.
  const alone = [...doc.querySelectorAll("div > img:only-child")].map((img) => img.parentElement!).filter((box) => !clean(box.textContent));
  const beside = (box: Element) => [box.previousElementSibling, box.nextElementSibling].some((el) => el && alone.includes(el as HTMLElement));
  for (const box of alone.filter(beside)) {
    const line = doc.createElement("p");
    line.append(...box.childNodes);
    box.replaceWith(line);
  }
  return aside;
}

/** Files, account pages and a wiki's own pages, which are not articles. */
const NOT_A_PAGE =
  /\.(?!html?$|php$|aspx?$|jsp$|md$)(?:pdf|zip|gz|tar|rar|7z|dmg|exe|png|jpe?g|gif|webp|svg|avif|ico|mp[34]|webm|mov|ogg|wav|css|js|json|xml|rss|atom|txt|csv|epub|docx?|xlsx?|pptx?)$|\/(?:log-?in|log-?out|sign-?in|sign-?up|register|feed|rss|print)(?:\.html?)?\/?$|\/(?:Special|Talk|Help|Portal|Category|File|Template|Template_talk|Wikipedia|User|User_talk):/i;

const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

/** What a link says; for one that is only an icon, what it says to a screen reader. */
const pageText = (link: Element) =>
  clean(link.textContent) || clean(link.getAttribute("aria-label")) || clean(link.getAttribute("title")) || clean(link.querySelector("img")?.getAttribute("alt"));

function collectLinks(links: Iterable<Element>, page: URL, taken: Set<string>, wanted: (url: URL) => boolean): PageLink[] {
  const found = new Map<string, PageLink>();
  for (const link of links) {
    const url = parseUrl(link.getAttribute("href") ?? "", page.href);
    if (!url || url.host !== page.host || NOT_A_PAGE.test(url.pathname) || !wanted(url)) continue;
    const key = pageKey(url.href);
    if (taken.has(key)) continue;
    url.hash = "";
    const text = pageText(link);
    const known = found.get(key);
    if (!known) found.set(key, { url: url.href, text });
    else if (!known.text) known.text = text;
  }
  for (const [key, link] of found) {
    taken.add(key);
    link.text ||= decodeURI(new URL(link.url).pathname);
  }
  return [...found.values()];
}

/**
 * Other pages of the site a reader may want as well: those the article links to, then
 * those beside or below it in the site's menus (the other chapters of a guide, say).
 */
function findLinkedPages(doc: Document, content: Element, page: URL): WebPage["linked"] {
  const taken = new Set([pageKey(page.href)]);
  const article = collectLinks(content.querySelectorAll("a[href]"), page, taken, () => true);
  const own = page.pathname.replace(/\/index\.\w+$/i, "/");
  const parent = own.replace(/[^/]*\/?$/, "");
  const menus = [...doc.querySelectorAll("a[href]")].filter((a) => !a.closest("footer, header, [role=contentinfo], [role=banner]"));
  const nearby = collectLinks(menus, page, taken, (url) => url.pathname !== "/" && (url.pathname.startsWith(parent) || (own.endsWith("/") && url.pathname.startsWith(own))));
  return { article, nearby };
}

/** What Markdown or Glade has no way to show, as something it does. */
function simplify(content: HTMLElement) {
  const doc = content.ownerDocument;
  for (const el of content.querySelectorAll("iframe, video, audio, embed, object")) {
    const src = el.getAttribute("src") ?? el.querySelector("source")?.getAttribute("src") ?? el.getAttribute("data");
    const url = src && parseUrl(src, content.baseURI);
    if (!url) {
      el.remove();
      continue;
    }
    const video = /(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([\w-]+)/.exec(url.href);
    const link = doc.createElement("a");
    link.href = video ? `https://www.youtube.com/watch?v=${video[1]}` : url.href;
    link.textContent = el.getAttribute("title")?.trim() || (video || el.localName === "video" ? "Video" : el.localName === "audio" ? "Audio" : url.host);
    const paragraph = doc.createElement("p");
    paragraph.append(link);
    el.replaceWith(paragraph);
  }
  // A drawing in the page itself becomes an image like the others.
  for (const svg of content.querySelectorAll("svg")) {
    if (svg.parentElement?.closest("svg")) continue;
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const img = doc.createElement("img");
    img.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
    img.alt = svg.getAttribute("aria-label") ?? svg.querySelector("title")?.textContent ?? "";
    svg.replaceWith(img);
  }
  for (const mark of content.querySelectorAll("mark")) mark.replaceWith(...mark.childNodes);
  // The note's title is its only H1.
  for (const h1 of content.querySelectorAll("h1")) {
    const h2 = doc.createElement("h2");
    h2.append(...h1.childNodes);
    h1.replaceWith(h2);
  }
}

/**
 * The article's own name. Pages add the site's name to theirs, in many ways ("B-tree - Wikipedia"),
 * so it is the heading that is one of the parts. Takes that heading out of the article, where it
 * would be shown twice.
 */
function findTitle(doc: Document, content: HTMLElement, found: string, site: string[]): string {
  const names = [doc.querySelector("title")?.textContent, doc.querySelector('meta[property="og:title"]')?.getAttribute("content"), found].map(clean);
  const parts = new Set(names.flatMap((name) => [name, ...name.split(/\s+[|·•–—\-:»«]\s+/)]).map(looseKey).filter(Boolean));

  const first = content.querySelector(HEADINGS);
  if (first && parts.has(headingKey(first))) {
    const before = content.ownerDocument.createRange();
    before.setStart(content, 0);
    before.setEndBefore(first);
    if (!before.toString().trim()) {
      const title = clean(first.textContent);
      first.remove();
      return title;
    }
  }
  const h1 = [...doc.querySelectorAll("h1")].find((h) => !h.closest("header nav, nav, footer") && looseKey(found).startsWith(headingKey(h)) && parts.has(headingKey(h)));
  if (h1) return clean(h1.textContent);

  // Or the page's one heading of the first level, worded a little differently than its name.
  const own = [...doc.querySelectorAll("h1")].filter((h) => headingKey(h) && !h.closest("nav, footer") && !site.some((name) => looseKey(name) === headingKey(h)));
  if (own.length && own.every((h) => headingKey(h) === headingKey(own[0]))) {
    const words = clean(own[0].textContent).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const named = new Set(names.join(" ").toLowerCase().match(/[\p{L}\p{N}]+/gu));
    if (words.length > 1 && words.filter((word) => named.has(word)).length >= words.length / 2) {
      [...content.querySelectorAll(HEADINGS)].find((h) => headingKey(h) === headingKey(own[0]))?.remove();
      return clean(own[0].textContent);
    }
  }
  // No such heading: at least without the site's or the author's name at the end, and what follows it.
  const name = clean(found);
  for (const separator of name.matchAll(/\s+[|·•–—\-:»«]\s+/g)) {
    const [next] = name.slice(separator.index + separator[0].length).split(/\s+[|·•–—\-:»«]\s+/);
    if (separator.index && site.some((s) => s && looseKey(s) === looseKey(next))) return name.slice(0, separator.index);
  }
  return name;
}

/** The author, if the page names them as one. A guess from its text is worse than nothing. */
function findAuthor(doc: Document, found: string): string {
  const author = clean(found);
  if (!author) return "";
  const stated = [
    ...[...doc.querySelectorAll('meta[name*="author" i], meta[property*="author" i], meta[name="twitter:creator" i]')].map((el) => el.getAttribute("content")),
    ...[...doc.querySelectorAll('script[type="application/ld+json"], [rel~="author"], [itemprop="author"], [class*="author" i], [class*="byline" i]')].map((el) => el.textContent),
  ];
  return stated.some((text) => clean(text).includes(author)) ? author : "";
}

/** Read a page: its article, without menus and ads, and what links in it refer to. */
export function readWebPage({ Defuddle }: Pick<Converter, "Defuddle">, html: string, address: string): WebPage {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = parseUrl(doc.querySelector("base[href]")?.getAttribute("href") ?? "", address)?.href ?? address;
  for (const link of doc.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href")!.trim();
    // Only the page's own sections: with a <base>, `#x` would otherwise point into that page.
    const url = href.startsWith("#") ? parseUrl(href, address) : parseUrl(href, base);
    if (url) link.setAttribute("href", url.href);
  }
  for (const img of doc.querySelectorAll("img")) {
    const lazy = img.getAttribute("data-src") ?? img.getAttribute("data-lazy-src") ?? img.getAttribute("data-original");
    if (lazy && !/^https?:/i.test(img.getAttribute("src") ?? "")) img.setAttribute("src", lazy);
    const src = bestImage(img);
    if (src && !src.startsWith("data:")) img.setAttribute("src", parseUrl(src, base)?.href ?? src);
    for (const name of ["srcset", "data-srcset", "data-src", "data-lazy-src", "data-original", "loading"]) img.removeAttribute(name);
  }
  for (const el of doc.querySelectorAll("iframe[src], video[src], audio[src], source[src], embed[src]")) {
    const url = parseUrl(el.getAttribute("src")!, base);
    if (url) el.setAttribute("src", url.href);
  }
  // With `img` made absolute, these would only offer smaller or relative copies.
  for (const source of doc.querySelectorAll("picture > source")) source.remove();

  // Text for screen readers only, and the "link to this heading" beside each heading.
  for (const el of doc.querySelectorAll(".sr-only, .visually-hidden, .visuallyhidden, .screen-reader-text")) if (!el.matches("h1, h1 *")) el.remove();
  for (const heading of doc.querySelectorAll(HEADINGS)) {
    for (const link of heading.querySelectorAll("a[href]")) {
      const rest = looseKey(heading.textContent ?? "").length - looseKey(link.textContent ?? "").length;
      if (rest > 0 && link.getAttribute("href")!.startsWith(`${address.split("#")[0]}#`)) {
        // Its id may be the one links use.
        if (link.id && !heading.id) heading.id = link.id;
        link.remove();
      }
    }
  }

  const sections = findSections(doc);
  const original = doc.cloneNode(true) as Document;
  const contents = setContentsAside(doc, address, sections);
  const galleries = setGalleriesAside(doc, address);
  // `parse`, not `parseAsync`: that one may ask other services for the page's text.
  const result = new Defuddle(doc, { url: address, includeReplies: false }).parse();

  const content = new DOMParser().parseFromString(result.content, "text/html").body;
  putContentsBack(content, contents);
  putBack(content, galleries);
  simplify(content);
  const page = new URL(address);
  return {
    url: address,
    title: findTitle(original, content, result.title, [result.site, result.author, page.host]) || decodeURI(page.pathname).split("/").filter(Boolean).pop()?.replace(/\.\w+$/, "") || page.host,
    author: findAuthor(original, result.author),
    published: /^\d{4}-\d{2}-\d{2}/.exec(result.published)?.[0] ?? "",
    content,
    sections,
    linked: findLinkedPages(original, content, page),
  };
}

export const hasText = (page: WebPage) => !!page.content.textContent?.trim() || !!page.content.querySelector("img");

/** The images in a page's article, each once. */
export function pageImages(page: WebPage): string[] {
  const sources = [...page.content.querySelectorAll("img")].map((img) => img.getAttribute("src") ?? "");
  return [...new Set(sources.filter((src) => /^(https?:|data:image\/)/i.test(src)))];
}

/** The anchor a page's `#id` has in the note made from it, or null. */
function sectionAnchor(page: WebPage, id: string): string | null {
  const name = page.sections.has(id) ? id : decodeFragment(id);
  const headings = [...page.content.querySelectorAll(HEADINGS)].map((h) => h.textContent ?? "");
  const slugs = headingSlugs([page.title, ...headings]);
  if (!page.sections.has(name)) {
    // No such id: some sites leave the headings without theirs. Then by the heading's name.
    const named = findSection([page.title, ...headings], name);
    return named < 0 ? null : slugs[named];
  }
  const at = page.sections.get(name);
  if (!at) return null;
  const same = headings.flatMap((text, i) => (looseKey(text) === at.key ? [i + 1] : []));
  // The page's own H1, which became the title.
  if (same.length === 0) return looseKey(page.title) === at.key ? slugs[0] : null;
  return slugs[same[Math.min(at.repeat, same.length - 1)]];
}

export interface SavedPages {
  /** Where the note for a page is, by `pageKey`. */
  notes: Map<string, { page: WebPage; path: string }>;
}

const yaml = (value: string) => JSON.stringify(value);

/** `* _ [ ] < \` and backticks mean something in a heading. */
const escapeTitle = (title: string) => title.replace(/[\\`*_[\]<]/g, "\\$&");

export interface PageNote {
  properties: [key: string, value: string][];
  /** The title as an H1, then the article. */
  body: string;
}

/** A note as a file. */
export const noteSource = ({ properties, body }: PageNote) =>
  `---\n${properties.map(([key, value]) => `${key}: ${key === "published" ? value : yaml(value)}`).join("\n")}\n---\n\n${body}`;

/**
 * The note for a page. Links to its own sections and to the other pages being saved
 * point at the notes; every other link goes to the web, where it went before.
 */
export function pageNote(
  { createMarkdownContent }: Pick<Converter, "createMarkdownContent">,
  page: WebPage,
  path: string,
  saved: SavedPages,
  images: Map<string, string>,
): PageNote {
  const content = page.content.cloneNode(true) as HTMLElement;
  // Written by hand after conversion: the converter would take a relative address for one on the site.
  const targets: string[] = [];
  const placeholder = (target: string) => `https://glade.invalid/${targets.push(target) - 1}/`;

  for (const link of content.querySelectorAll("a[href]")) {
    const url = parseUrl(link.getAttribute("href")!, page.url);
    if (!url) continue;
    const note = saved.notes.get(pageKey(url.href));
    if (!note) continue;
    const id = url.hash.slice(1);
    const anchor = id ? sectionAnchor(note.page, id) : null;
    if (note.page === page) {
      // A place in this page with no heading (a footnote, a figure) is only on the web.
      if (anchor) link.setAttribute("href", placeholder(`#${encodeURI(anchor)}`));
      continue;
    }
    link.setAttribute("href", placeholder(relativeLink(path, note.path) + (anchor ? `#${encodeURI(anchor)}` : "")));
  }
  for (const img of content.querySelectorAll("img")) {
    const local = images.get(img.getAttribute("src") ?? "");
    if (local) img.setAttribute("src", placeholder(local));
  }

  // A grid is written like the editor does: one image per line.
  const nextLine = "gladenextimage";
  const followers = [...content.querySelectorAll("img + img")].filter(
    (img) => !img.closest("table") && [...img.parentElement!.childNodes].every((node) => (node as Element).localName === "img" || !node.textContent?.trim()),
  );
  for (const img of followers) img.before(nextLine);

  const body = createMarkdownContent(content.innerHTML, page.url)
    .replace(new RegExp(`\\s*${nextLine}\\s*`, "g"), "\n")
    .replace(/https:\/\/glade\.invalid\/(\d+)\//g, (_, i) => targets[Number(i)])
    .trim();
  const properties: PageNote["properties"] = [["source", page.url]];
  if (page.author) properties.push(["author", page.author]);
  if (page.published) properties.push(["published", page.published]);
  return { properties, body: `# ${escapeTitle(page.title)}\n\n${body}\n` };
}
