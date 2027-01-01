import Image, { type ImageOptions } from "@tiptap/extension-image";
import MarkdownIt from "markdown-it";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useStore } from "@/store";
import { embedMarkdown, embedOf, parseEmbeds } from "@/lib/embeds";
import { encodePath, isAbsolutePath, readableHref, relativeLink } from "@/lib/links";
import { defaultMarkdownSerializer } from "@tiptap/pm/markdown";
import { InputRule } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { openLightbox } from "@/components/Lightbox";
import { addPastedImages, readBlobs } from "@/lib/insertImage";
import { gridStyles, imageCount, isPictureParagraph, type ImageSize } from "@/lib/imageGrid";
import { startImageDrag } from "../blocks/imagePointerDrag";
import { paneNotePath } from "./PaneNote";

/** Resolve a markdown image source to something the webview can load. */
export function displayImageSrc(src: string | null | undefined, notePath?: string | null): string | null | undefined {
  if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith("file:")) return src;
  const { activeNote, target } = useStore.getState();
  const current = notePath ?? activeNote?.path;
  if (!current) return src;

  const embed = embedOf(src);
  // An embed's file is found by the app: this is the note's folder, and the name goes with it.
  let decoded = embed ? "." : src.startsWith("file://") ? src.slice(7) : src;
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep as is
  }
  let abs = decoded;
  if (!isAbsolutePath(decoded)) {
    const noteAbs = isAbsolutePath(current)
      ? current
      : `${target?.path ?? ""}/${current}`;
    const parts = noteAbs.split("/").slice(0, -1);
    for (const seg of decoded.split("/")) {
      if (seg === "..") parts.pop();
      else if (seg !== "." && seg !== "") parts.push(seg);
    }
    abs = parts.join("/");
  }
  const url = convertFileSrc(abs, "glade-img") + (embed ? `?embed=${encodeURIComponent(embed.target)}` : "");
  // Changes only when an image or other non-note file changed, so a note save never reloads images.
  const version = useStore.getState().assetsVersion;
  return version > 0 ? `${url}${embed ? "&" : "?"}glade_version=${version}` : url;
}

/** Undo `displayImageSrc` for pasted HTML so markdown keeps a relative path. */
export function restoreImageSrc(src: string | null): string | null {
  if (!src) return src;
  const local = src.replace(/\?glade_version=\d+$/, "");
  const m = local.match(/^(?:glade-img:\/\/localhost|http:\/\/glade-img\.localhost)\/(.+)$/);
  if (!m) return src;
  let abs: string;
  try {
    abs = decodeURIComponent(m[1]);
  } catch {
    return src;
  }
  const { activeNote, target } = useStore.getState();
  if (!activeNote) return abs;
  const noteAbs = isAbsolutePath(activeNote.path) ? activeNote.path : `${target?.path ?? ""}/${activeNote.path}`;
  return relativeLink(noteAbs, abs);
}

/** Sizes of the images loaded so far, by address: a grid is laid out from them. */
const sizes = new Map<string, ImageSize>();
/** A picture's address, whatever its version. */
export const sizeKey = (src: string) => src.replace(/[?&]glade_version=\d+$/, "");

/** The pictures that turned out not to be there, by address. */
export const missingImages = new Set<string>();

/** What the file behind a shown address is called. */
export function imageName(address: string): string {
  if (/^data:/i.test(address)) return "Image";
  const [path, query] = address.split("?");
  try {
    return (new URLSearchParams(query).get("embed") ?? decodeURIComponent(path)).split("/").pop() || address;
  } catch {
    return path.split("/").pop() || address;
  }
}

const FROM_MARKDOWN = "data-from-markdown";
/** An embed's own address, for when it is copied: what is shown can't tell it. */
const EMBED = "data-embed";

function escapeAttribute(value: string, inTable: boolean): string {
  const escaped = value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return inTable ? escaped.replace(/\|/g, "&#124;") : escaped;
}

/**
 * How to show a paragraph of nothing but images: a picture (one image, not
 * linked) or a row (badges and the like). Null when there is text as well.
 */
function imageParagraphClass(node: PMNode): string | null {
  if (node.type.name !== "paragraph") return null;
  let images = 0;
  let linked = false;
  let other = false;
  node.forEach((child) => {
    if (child.type.name === "image") {
      images++;
      if (child.marks.some((mark) => mark.type.name === "link")) linked = true;
    } else if (child.type.name !== "hardBreak" && child.text?.trim() !== "") other = true;
  });
  if (images === 0 || other) return null;
  // A lone image makes the line as tall as itself, and so the caret beside it.
  const lone = images === 1 ? " image-lone" : "";
  return (images === 1 && !linked ? "image-paragraph image-single" : "image-paragraph") + lone;
}

/** How the images of a grid are sized, once all of them have loaded. */
function gridStylesOf(paragraph: PMNode, notePath: string | null | undefined): string[] | null {
  const own: ImageSize[] = [];
  let missing = false;
  paragraph.forEach((child) => {
    if (child.type.name !== "image") return;
    const size = sizes.get(sizeKey(displayImageSrc(child.attrs.src, notePath) ?? ""));
    if (size) own.push(size);
    else missing = true;
  });
  return missing ? null : gridStyles(own);
}

/** The image that Backspace or Delete at a caret in a paragraph of images removes, with the space around it. */
function imageAtCaret(paragraph: PMNode, offset: number, back: boolean): { from: number; to: number; image: number } | null {
  let found: { from: number; to: number; image: number } | null = null;
  paragraph.forEach((child, at) => {
    if (child.type.name !== "image") return;
    const end = at + child.nodeSize;
    if (back && end <= offset) found = { from: at, to: offset, image: at };
    else if (!back && at >= offset && !found) found = { from: offset, to: end, image: at };
  });
  return found;
}

const typed = new MarkdownIt();
/** A file name with a space in it, with or without a title after it. */
const SPACED = /\]\((?!<)([^<>]+?\.(?:png|jpe?g|gif|webp|svg|avif|bmp))(\s+(?:"[^"]*"|'[^']*'))?\)$/i;

/** The image that typed Markdown stands for. Unlike in a file, its name may have spaces. */
function typedImage(text: string): { src: string; alt: string; title: string | null } | null {
  for (const source of [text, text.replace(SPACED, "](<$1>$2)")]) {
    const [token, ...rest] = typed.parseInline(source, {})[0]?.children ?? [];
    if (token?.type === "image" && !rest.length) return { src: token.attrGet("src") ?? "", alt: token.content, title: token.attrGet("title") };
  }
  return null;
}

/**
 * Image whose stored `src` stays exactly as written in the markdown; only the
 * rendered element points at the local-image protocol.
 */
export const LocalImage = Image.extend<ImageOptions & { readTitle: (title: string) => string; nameMissing: boolean }>({
  addOptions() {
    return { ...this.parent!(), /** What there is to read of a title, for its tooltip. */ readTitle: (title: string) => title, /** A picture that isn't there shows its file's name. */ nameMissing: false };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any, parent: any, index: number) {
          const { src, alt, title, width, height } = node.attrs;
          // Each image of a grid on a line of its own; in a table a line is a row.
          if (index > 0 && !state.inTable && isPictureParagraph(parent)) state.out = `${state.out.replace(/ +$/, "")}\n`;
          if (width || height) {
            // Markdown has no way to give an image a size.
            const attrs = Object.entries({ src, alt, title, width, height })
              .filter(([, value]) => value)
              .map(([name, value]) => ` ${name}="${escapeAttribute(String(value), !!state.inTable)}"`);
            state.write(`<img${attrs.join("")}>`);
            return;
          }
          if (embedOf(src)) return state.write(embedMarkdown(src, !!state.inTable));
          // An <img> may have spaces in its src; a markdown destination can't.
          const target = readableHref(src ?? "").replace(/\s/g, (space: string) => encodePath(space));
          defaultMarkdownSerializer.nodes.image(state, node.type.create({ ...node.attrs, src: target }), parent, index);
        },
        parse: {
          setup: parseEmbeds,
          // Data images already in a note are kept; pasted HTML ones still aren't let in.
          updateDOM(element: HTMLElement) {
            element.querySelectorAll('img[src^="data:image/"]').forEach((img) => img.setAttribute(FROM_MARKDOWN, ""));
          },
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: `img[src]:not([src^="data:"]), img[${FROM_MARKDOWN}]` }];
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      src: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute(EMBED) ?? restoreImageSrc(el.getAttribute("src")) },
    };
  },

  addInputRules() {
    // In place of the parent's rule, which takes no title or name with a space in it.
    return [new InputRule({
      find: /(?<!\S)!\[(?:(?!!\[)[^\n])*\]\((?:(?!!\[)[^\n])*\)$/,
      handler: ({ state, range, match }) => {
        const attrs = typedImage(match[0]);
        if (!attrs) return null;
        state.tr.replaceWith(range.from, range.to, this.type.create(attrs));
      },
    }), new InputRule({
      find: /(?<!\\)!(\[\[[^[\]\r\n]+\]\])$/,
      handler: ({ state, range, match }) => {
        const { $from } = state.selection;
        if (!embedOf(match[1]) || $from.parent.type.spec.code || $from.marks().some((mark) => mark.type.spec.code)) return null;
        state.tr.replaceWith(range.from, range.to, this.type.create({ src: match[1] }));
      },
    })];
  },

  addKeyboardShortcuts() {
    // Between two images is a space that can't be seen: take the image with it.
    const remove = (back: boolean) => () => {
      const { selection, tr } = this.editor.state;
      const { $from } = selection;
      if (!selection.empty || !isPictureParagraph($from.parent) || imageCount($from.parent) < 2) return false;
      const found = imageAtCaret($from.parent, $from.parentOffset, back);
      if (!found) return false;
      const start = $from.start();
      tr.delete(start + found.from, start + found.to);
      // No space left behind at the end of the line, which would show up in the file.
      const last = tr.doc.nodeAt($from.before())?.lastChild;
      const end = tr.mapping.map($from.end());
      if (last?.isText) tr.delete(end - last.nodeSize, end);
      this.editor.view.dispatch(tr.scrollIntoView());
      return true;
    };
    return { ...this.parent?.(), Backspace: remove(true), Delete: remove(false) };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const { readTitle, nameMissing } = this.options;
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        view(view) {
          const unsubscribe = useStore.subscribe((state, previous) => {
            if (state.assetsVersion === previous.assetsVersion) return;
            // Decorations change the rendered URL without editing the image's Markdown attributes.
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta("localImagesChanged", true));
          });
          // A grid needs the sizes of its images. "load" doesn't bubble, so it is caught on the way down.
          let frame = 0;
          const measured = (event: Event) => {
            const img = event.target;
            if (!(img instanceof HTMLImageElement) || img.classList.contains("ProseMirror-separator")) return;
            const src = sizeKey(img.getAttribute("src") ?? "");
            // One that can't be shown still has a place.
            const loaded = event.type === "load";
            const turned = loaded ? missingImages.delete(src) : !missingImages.has(src) && !!missingImages.add(src);
            const size = loaded ? { width: img.naturalWidth, height: img.naturalHeight } : { width: 240, height: 160 };
            const known = sizes.get(src);
            const same = known?.width === size.width && known.height === size.height;
            sizes.set(src, size);
            if (!(nameMissing && turned) && (same || !img.closest("p.image-paragraph:not(.image-lone)"))) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
              if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta("localImagesChanged", true));
            });
          };
          view.dom.addEventListener("load", measured, true);
          view.dom.addEventListener("error", measured, true);
          return {
            destroy: () => {
              unsubscribe();
              cancelAnimationFrame(frame);
              view.dom.removeEventListener("load", measured, true);
              view.dom.removeEventListener("error", measured, true);
            },
          };
        },
        props: {
          // Images on their own get room around them; those in a sentence sit in the line.
          decorations(state) {
            const found: Decoration[] = [];
            const { selection } = state;
            state.doc.descendants((node, pos) => {
              if (node.type.name === "image") {
                const src = node.attrs.src as string | null;
                const title = node.attrs.title as string | null;
                // An empty `title` is no native tooltip. The file and what is copied keep the real one.
                const read = title && readTitle(title);
                if (title) found.push(Decoration.node(pos, pos + node.nodeSize, { title: "", ...(read && { "data-title": read, "aria-description": read }) }));
                if (src && (!/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("file:"))) {
                  const display = displayImageSrc(src, paneNotePath(editor));
                  const width = embedOf(src)?.width;
                  if (display) found.push(Decoration.node(pos, pos + node.nodeSize, { src: display, ...(width && { width: String(width), style: `--embed-width: ${width}px` }) }));
                }
                const shown = nameMissing && displayImageSrc(src, paneNotePath(editor));
                if (shown && missingImages.has(sizeKey(shown))) found.push(Decoration.inline(pos, pos + node.nodeSize, { nodeName: "span", class: "missing-picture", "data-name": node.attrs.alt || imageName(shown) }));
                return false;
              }
              if (!node.isTextblock) return true;
              const name = imageParagraphClass(node);
              if (name) {
                const inCell = state.doc.resolve(pos).parent.type.name.startsWith("table");
                const styles = !inCell && isPictureParagraph(node) ? gridStylesOf(node, paneNotePath(editor)) : null;
                found.push(Decoration.node(pos, pos + node.nodeSize, { class: styles ? `${name} image-grid` : name }));
                if (styles) {
                  let index = 0;
                  node.forEach((child, offset) => {
                    if (child.type.name !== "image") return;
                    const from = pos + 1 + offset;
                    found.push(Decoration.node(from, from + child.nodeSize, { style: styles[index++] }));
                  });
                }
                // The caret is hidden beside a lone image or in a grid (it would be as tall as the image),
                // so an image shows that it is where the caret is: Backspace or Delete removes it.
                if ((styles || name.includes("image-lone")) && selection.empty && selection.from > pos && selection.from < pos + node.nodeSize) {
                  const offset = selection.from - pos - 1;
                  const at = (imageAtCaret(node, offset, true) ?? imageAtCaret(node, offset, false))?.image;
                  if (at !== undefined) found.push(Decoration.node(pos + 1 + at, pos + 2 + at, { class: "image-caret" }));
                }
              }
              return true;
            });
            return DecorationSet.create(state.doc, found);
          },
          // A screenshot or copied image becomes a file next to the note. Rich clipboard
          // content (HTML) is left to the normal paste.
          handlePaste: (_view, event, slice) => {
            const data = event.clipboardData;
            const images = data ? Array.from(data.files).filter((f) => f.type.startsWith("image/")) : [];
            const notePath = (editor.storage as any)?.paneNote?.path as string | null | undefined;
            // What the webview pasted by itself, having said nothing of it before.
            const blobs: string[] = [];
            slice.content.descendants((node) => { if (String(node.attrs.src ?? "").startsWith("blob:")) blobs.push(node.attrs.src); });
            if (blobs.length > 0) {
              if (notePath) void addPastedImages(editor, notePath, readBlobs(blobs));
              return true;
            }
            if (!data || images.length === 0 || !notePath || data.types.includes("text/html")) return false;
            event.preventDefault();
            void addPastedImages(editor, notePath, images);
            return true;
          },
          handleDOMEvents: {
            // Images are moved with the pointer, like blocks: the webview has no drags of its own.
            dragstart: (_view, event) => {
              if (!(event.target instanceof HTMLImageElement)) return false;
              event.preventDefault();
              return true;
            },
            pointerdown: (view, event) => {
              const el = event.target;
              if (el instanceof HTMLImageElement && !el.classList.contains("ProseMirror-separator") && !el.closest("a")) startImageDrag(event, view, el);
              return false;
            },
            // Plain click on an image opens it in the lightbox; modified clicks keep selecting.
            // A linked image is a link: left to LinkBehavior, which also stops the webview navigating.
            click: (_view, event) => {
              const el = event.target as HTMLElement | null;
              if (!el || el.tagName !== "IMG" || el.classList.contains("ProseMirror-separator") || el.closest("a")) return false;
              if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
              const img = el as HTMLImageElement;
              if (img.closest(".missing-picture")) return false;
              openLightbox(img.currentSrc || img.src, img.alt);
              return true;
            },
          },
        },
      }),
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const notePath = (this.editor?.storage as any)?.paneNote?.path as string | null | undefined;
    const { src } = HTMLAttributes;
    return ["img", { ...HTMLAttributes, src: displayImageSrc(src, notePath), ...(embedOf(src) && { [EMBED]: src }) }];
  },
});
