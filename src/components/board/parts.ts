/**
 * A card read as a title and a description: its first line, and the rest. The file
 * holds one Markdown text, which the Obsidian Kanban plugin shows as it is.
 */
import MarkdownIt from "markdown-it";
import { parseEmbeds } from "@/lib/embeds";
import { coverAt, PICTURE, titleOf } from "./covers";

export interface CardParts {
  title: string;
  description: string;
  /** Blank lines between the two, kept when the card is written again. */
  gap: number;
  /** The line of the card's text the description starts on. */
  offset: number;
}

/** A first line that is a checklist item, a list or only pictures isn't a title. */
const NOT_A_TITLE = /^\s*(?:[-*+]\s|\d{1,9}[.)]\s|```|~~~|>|(?:(?:!\[[^\]]*\]\([^)]*\)|!\[\[[^[\]]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp)(?:[#|][^[\]]*)?\]\])\s*)+$)/i;

export interface ChecklistItem {
  bullet: string;
  /** The character in its box. */
  mark: string;
  text: string;
  /** Its line in the description. */
  line: number;
}

export interface Checklist {
  /** The description without the checklist. */
  notes: string;
  items: ChecklistItem[];
  /** Blank lines between the two. */
  gap: number;
}

const ITEM = /^([-*+]) \[([ xX])\](?:[ \t]+(.*))?$/;

/** The task list a description ends with is the card's checklist. */
export function splitChecklist(description: string): Checklist {
  const lines = description.split("\n");
  const items: ChecklistItem[] = [];
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const item = ITEM.exec(lines[i]);
    if (item) {
      items.unshift({ bullet: item[1], mark: item[2], text: item[3] ?? "", line: i });
      start = i;
    } else if (lines[i].trim()) break;
  }
  let end = start;
  while (end > 0 && !lines[end - 1].trim()) end--;
  return { notes: lines.slice(0, end).join("\n"), items, gap: end && items.length ? start - end : 0 };
}

export function joinChecklist(notes: string, items: Omit<ChecklistItem, "line">[], gap = 0): string {
  const list = items.map((item) => `${item.bullet} [${item.mark}] ${item.text}`.trimEnd()).join("\n");
  if (!list) return notes.trimEnd();
  return notes.trim() ? `${notes.trimEnd()}${"\n".repeat(gap + 1)}${list}` : list;
}

/** A description with pictures added after its text, above the checklist. */
export function withPictures(description: string, pictures: string): string {
  const { notes, items, gap } = splitChecklist(description);
  return joinChecklist([notes, pictures].filter(Boolean).join("\n\n"), items, gap);
}

const markdown = new MarkdownIt({ html: false });
parseEmbeds(markdown);

export function splitCard(text: string): CardParts {
  const lines = text.split("\n");
  if (NOT_A_TITLE.test(lines[0])) return { title: "", description: text, gap: 0, offset: 0 };
  let start = 1;
  while (start < lines.length && !lines[start].trim()) start++;
  const pictures = lines[0].match(PICTURE);
  if (pictures) {
    // Pictures beside the title are shown with the description, on a line of their
    // own that stands where the title's was, so the others keep their numbers.
    return {
      title: lines[0].replace(PICTURE, "").replace(/[ \t]{2,}/g, " ").trim(),
      description: [pictures.join(" "), ...lines.slice(1)].join("\n"),
      gap: 0,
      offset: 0,
    };
  }
  return {
    title: lines[0],
    description: lines.slice(start).join("\n"),
    gap: start < lines.length ? start - 1 : 0,
    offset: start,
  };
}

export function composeCard(title: string, description: string, gap = 0): string {
  const rest = description.replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  if (!title.trim()) return rest;
  return rest ? `${title.trim()}${"\n".repeat(gap + 1)}${rest}` : title.trim();
}

/** A card as Markdown to paste elsewhere: its title as a heading, then its description and checklist. */
export function cardMarkdown(text: string): string {
  const { title, description } = splitCard(text);
  const { notes, items } = splitChecklist(description);
  const heading = title.trim() ? `# ${title.trim()}` : "";
  const checklist = items.map((item) => `${item.bullet} [${item.mark}] ${item.text}`.trimEnd()).join("\n");
  return [heading, notes.trim(), checklist].filter(Boolean).join("\n\n");
}

export interface CardSummary {
  /** The title without its pictures. */
  title: string;
  /** The picture it shows, if any. */
  cover: string | null;
  /** Its first picture, cover or not. */
  picture: string | null;
  /** Whether there is a description beyond checklists and pictures. */
  notes: boolean;
  tasks: { done: number; total: number };
}

/** What the front of a card shows. */
export function summarizeCard(text: string): CardSummary {
  const { title, description } = splitCard(text);
  const pictures: { src: string; title: string | null }[] = [];
  let notes = false;
  const tasks = { done: 0, total: 0 };
  const tokens = markdown.parse(text, {});
  tokens.forEach((token, i) => {
    for (const child of token.children ?? []) {
      if (child.type === "image") pictures.push({ src: child.attrGet("src") ?? "", title: child.attrGet("title") });
    }
    if (token.type !== "inline" || tokens[i - 2]?.type !== "list_item_open") return;
    const box = /^\[([ xX])\](?:\s|$)/.exec(token.content);
    if (!box) return;
    tasks.total++;
    if (box[1] !== " ") tasks.done++;
  });
  notes = description
    .split("\n")
    .some((line) => !/^[\s>]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:\s|$)/.test(line) && line.replace(PICTURE, "").trim() !== "");
  const cover = pictures[coverAt(pictures.map(titleOf))]?.src ?? null;
  return { title, cover, picture: pictures[0]?.src ?? null, notes, tasks };
}
