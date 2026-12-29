/**
 * Which of a card's pictures is its cover. The first one, unless a picture says otherwise in
 * its title: `![](a.png "cover")` is chosen, and `![](a.png "no-cover")` leaves the card
 * without one. Plain Markdown, so it goes where the picture goes and other apps show the same.
 * An embedded picture has no title and says it before its size: `![[a.png|cover|200]]`.
 */
import MarkdownIt from "markdown-it";
import { embedMarkdown, embedOf, parseEmbeds, withLabel } from "@/lib/embeds";

const MARK = /(?:^|\s*\|\s*)(cover|no-cover)$/;

type Title = string | null | undefined;

/** A picture's own title, without the mark after it. */
export const ownTitle = (title: Title): string => (title ?? "").replace(MARK, "");

const marked = (title: Title, mark: string) => [ownTitle(title), mark].filter(Boolean).join(" | ");

/** Where a picture has its mark: in its title, or in an embed's label. */
export const titleOf = ({ src, title }: { src: string; title: Title }): Title => embedOf(src)?.label ?? title;

/** A picture with another title, which an embed has in its address. */
export function retitled({ src, title }: { src: string; title: Title }, next: string): { src: string; title: string | null } {
  if (!embedOf(src)) return { src, title: next || null };
  return { src: withLabel(src, next.replace(/ \| (?=(?:no-)?cover$)/, "|")), title: title ?? null };
}

/** The place of the cover among a card's pictures, given their titles; -1 for none. */
export function coverAt(titles: Title[]): number {
  const marks = titles.map((title) => MARK.exec(title ?? "")?.[1]);
  const chosen = marks.indexOf("cover");
  if (chosen >= 0) return chosen;
  return titles.length && !marks.includes("no-cover") ? 0 : -1;
}

/** The titles with a picture made the cover, or, when it is that already, with no cover. */
export function toggleCover(titles: Title[], at: number): string[] {
  const own = titles.map(ownTitle);
  if (coverAt(titles) === at) own[at] = marked(own[at], "no-cover");
  // The first one needs no saying.
  else if (at !== 0) own[at] = marked(own[at], "cover");
  return own;
}

/** A picture in Markdown: its description and address, then its title; or an embed's address. */
export const PICTURE = /(!\[(?:\\.|[^\]\\])*\]\((<[^>]*>|(?:\\.|[^()\s\\]|\([^()]*\))*))(?:\s+("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\)|!(\[\[[^[\]\r\n]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp)(?:[#|\\][^[\]\r\n]*)?\]\])(?!\()/gi;

export interface Picture {
  /** Its address. */
  src: string;
  title: string | null;
  /** Where it is written; null when that can't be told, as with a reference. */
  at: { start: number; end: number; head: string } | null;
}

const markdown = new MarkdownIt({ html: false });
parseEmbeds(markdown);

/** The pictures in some Markdown, in the order they are shown. */
export function picturesIn(text: string): Picture[] {
  const written = [...text.matchAll(PICTURE)];
  return markdown.parse(text, {}).flatMap((token) => token.children ?? []).flatMap((token) => {
    if (token.type !== "image") return [];
    const src = token.attrGet("src") ?? "";
    // What only looks like one, in code, is passed over.
    const found = written.findIndex((match) => match[4] ? match[4].replace(/\\\|/g, "|") === src : markdown.normalizeLink(markdown.utils.unescapeAll(match[2].replace(/^<|>$/g, ""))) === src);
    const match = found < 0 ? null : written.splice(0, found + 1)[found];
    return [{ src, title: token.attrGet("title"), at: match && { start: match.index, end: match.index + match[0].length, head: match[1] } }];
  });
}

/** Makes a picture the cover, or takes the cover away when it is that already. */
export function toggleCoverIn(text: string, at: number): string {
  const pictures = picturesIn(text);
  const before = pictures.map(titleOf);
  const titles = toggleCover(before, at);
  let next = text;
  for (let i = pictures.length - 1; i >= 0; i--) {
    const { at: place, src } = pictures[i];
    if (!place || (before[i] ?? "") === titles[i]) continue;
    if (embedOf(src)) {
      const inTable = /^\s*\|/.test(next.slice(next.lastIndexOf("\n", place.start) + 1));
      next = `${next.slice(0, place.start)}${embedMarkdown(retitled(pictures[i], titles[i]).src, inTable)}${next.slice(place.end)}`;
      continue;
    }
    const written = titles[i] ? ` "${titles[i].replace(/[\\"]/g, "\\$&")}"` : "";
    next = `${next.slice(0, place.start)}${place.head}${written})${next.slice(place.end)}`;
  }
  return next;
}

/** Takes a picture out, with a link that was only around it and the line it leaves empty. */
export function withoutPicture(text: string, at: number): string {
  const place = picturesIn(text)[at]?.at;
  if (!place) return text;
  let { start, end } = place;
  const link = text[start - 1] === "[" ? /^\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/.exec(text.slice(end)) : null;
  if (link) {
    start--;
    end += link[0].length;
  }
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const to = text.indexOf("\n", end) < 0 ? text.length : text.indexOf("\n", end);
  const line = (text.slice(from, start).replace(/[ \t]+$/, " ") + text.slice(end, to).trimStart()).trimEnd();
  if (line.trim()) return text.slice(0, from) + line + text.slice(to);
  const above = text.slice(0, from).trimEnd();
  const below = text.slice(to).replace(/^(?:[ \t]*\n)+/, "");
  if (!above || !below.trim()) return above || below;
  // Blank lines on either side become those of one.
  const gap = /\n[ \t]*\n[ \t]*$/.test(text.slice(0, from)) || /^\n[ \t]*\n/.test(text.slice(to)) ? "\n\n" : "\n";
  return above + gap + below;
}
