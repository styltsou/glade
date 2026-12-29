/**
 * Pictures embedded the way Obsidian writes them: `![[name.png]]`, `![[name.png|200]]` or
 * `![[name.png|A view|200x100]]`. The file is found by its name, next to the note or anywhere
 * in the folder. Such an image has the whole `[[...]]` for its address, so that it is written
 * back as it was. An embedded note or PDF is left as text.
 */
import type MarkdownIt from "markdown-it";

export interface Embed {
  /** The file's name, or a path to it. */
  target: string;
  /** What is between the name and the size. */
  label: string;
  /** Its width, or its width and height: `200` or `200x100`. */
  size: string | null;
  width: number | null;
}

const SIZE = /^\s*(\d+)(?:x\d+)?\s*$/;

export function embedOf(src: string | null | undefined): Embed | null {
  const body = /^\[\[([^[\]\r\n]+)\]\]$/.exec(src ?? "")?.[1];
  if (!body) return null;
  const [file, ...rest] = body.split("|");
  const target = file.split("#")[0].trim();
  if (!/[^/]\.(?:png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(target)) return null;
  const size = SIZE.exec(rest[rest.length - 1] ?? "");
  return { target, label: (size ? rest.slice(0, -1) : rest).join("|"), size: size && size[0], width: size && Number(size[1]) };
}

/** The address with another label, keeping the file and the size. */
export function withLabel(src: string, label: string): string {
  const size = embedOf(src)?.size;
  return `[[${[src.slice(2, -2).split("|")[0], label, size].filter(Boolean).join("|")}]]`;
}

/** The address without its size, for an image that is laid out with others. */
export function withoutSize(src: string): string {
  const embed = embedOf(src);
  return embed?.size ? `[[${[src.slice(2, -2).split("|")[0], embed.label].filter(Boolean).join("|")}]]` : src;
}

/** An embed's address as Markdown; in a table, a pipe would start a cell. */
export const embedMarkdown = (src: string, inTable: boolean) => `!${inTable ? src.replace(/\|/g, "\\|") : src}`;

const installed = new WeakSet<MarkdownIt>();

/** Read embedded pictures as images. */
export function parseEmbeds(md: MarkdownIt): void {
  if (installed.has(md)) return;
  installed.add(md);
  md.inline.ruler.before("image", "embed", (state, silent) => {
    if (!state.src.startsWith("![[", state.pos)) return false;
    const end = state.src.indexOf("]]", state.pos + 3);
    // `![[a.png]](b.png)` is an ordinary image.
    if (end < 0 || state.src[end + 2] === "(") return false;
    const src = state.src.slice(state.pos + 1, end + 2);
    const embed = embedOf(src);
    if (!embed) return false;
    if (!silent) {
      const token = state.push("image", "img", 0);
      token.attrs = [["src", src], ["alt", ""]];
      const text = new state.Token("text", "", 0);
      text.content = token.content = embed.label || embed.target.split("/").pop()!;
      token.children = [text];
    }
    state.pos = end + 2;
    return true;
  });
}
