import { useLayoutEffect, useMemo, useRef, type MouseEvent } from "react";
import MarkdownIt from "markdown-it";
import { parseWikiLinks } from "@/components/editor/extensions/wikiLinks";
import { displayImageSrc, imageName, missingImages, sizeKey } from "@/components/editor/extensions/LocalImage";
import { openLightbox } from "@/components/Lightbox";
import { embedOf, parseEmbeds } from "@/lib/embeds";
import { openLink } from "@/lib/openLink";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";
import { ownTitle } from "./covers";

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
parseWikiLinks(markdown);
parseEmbeds(markdown);

// The plugin writes a line break inside a card's line as <br>. Read here, and not
// swapped for a newline beforehand, so that every line keeps its number.
markdown.inline.ruler.before("text", "card_break", (state, silent) => {
  const match = /^<br\s*\/?>/i.exec(state.src.slice(state.pos, state.pos + 8));
  if (!match) return false;
  if (!silent) state.push("hardbreak", "br", 0);
  state.pos += match[0].length;
  return true;
});

// Checklist items, each knowing its line in the card, which is what ticking changes.
markdown.core.ruler.after("inline", "card_tasks", (state) => {
  state.tokens.forEach((token, i) => {
    if (token.type !== "inline" || state.tokens[i - 1]?.type !== "paragraph_open" || state.tokens[i - 2]?.type !== "list_item_open") return;
    const box = /^\[([ xX])\](?:\s+|$)/.exec(token.content);
    const first = token.children?.[0];
    if (!box || first?.type !== "text") return;
    first.content = first.content.slice(box[0].trimEnd().length).trimStart();
    const input = new state.Token("html_inline", "", 0);
    const done = box[1] !== " ";
    input.content = `<input type="checkbox" data-line="${token.map![0]}" aria-label="${state.md.utils.escapeHtml(token.content.slice(box[0].length).split("\n")[0] || "Checklist item")}"${done ? " checked" : ""}> `;
    token.children!.unshift(input);
    state.tokens[i - 2].attrJoin("class", done ? "task done" : "task");
  });
});

const image = markdown.renderer.rules.image!;
markdown.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index];
  const width = embedOf(token.attrGet("src"))?.width;
  if (width) token.attrSet("style", `--embed-width: ${width}px`);
  token.attrSet("src", displayImageSrc(token.attrGet("src"), env.notePath) ?? "");
  const title = ownTitle(token.attrGet("title"));
  if (title) token.attrSet("title", title);
  else token.attrs = token.attrs!.filter(([name]) => name !== "title");
  // The card is what is dragged, not its picture.
  token.attrSet("draggable", "false");
  const shown = token.attrGet("src")!;
  const name = markdown.utils.escapeHtml(token.content || imageName(shown));
  return `<span class="${missingImages.has(sizeKey(shown)) ? "missing-picture" : ""}" data-name="${name}">${image(tokens, index, options, env, self)}</span>`;
};

/** A card's Markdown. Its links open as they do in a note. */
export function CardText({ text, notePath, onToggle, className }: {
  text: string;
  notePath: string;
  /** Tick or untick the checklist item on a line; without it the boxes only show. */
  onToggle?: (line: number) => void;
  className?: string;
}) {
  // A changed picture on disk gets a new address.
  const assets = useStore((s) => s.assetsVersion);
  const html = useMemo(() => markdown.render(text, { notePath }), [text, notePath, assets]);
  const box = useRef<HTMLDivElement>(null);
  /** Ticking rewrites the text, which would drop the keyboard from the box. */
  const ticked = useRef<string | null>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    const settled = ({ type, target }: Event) => {
      if (!(target instanceof HTMLImageElement)) return;
      const key = sizeKey(target.getAttribute("src") ?? "");
      if (type === "error") missingImages.add(key);
      else missingImages.delete(key);
      target.parentElement!.classList.toggle("missing-picture", type === "error");
    };
    // Neither bubbles, so they are caught on the way down.
    element.addEventListener("load", settled, true);
    element.addEventListener("error", settled, true);
    return () => {
      element.removeEventListener("load", settled, true);
      element.removeEventListener("error", settled, true);
    };
  }, []);
  const pressed = useRef<{ line: string; was: boolean } | null>(null);
  useLayoutEffect(() => {
    if (ticked.current !== null) box.current?.querySelector<HTMLElement>(`input[data-line="${ticked.current}"]`)?.focus();
    ticked.current = null;
    if (!pressed.current) return;
    const { line, was } = pressed.current;
    pressed.current = null;
    const input = box.current?.querySelector<HTMLInputElement>(`input[data-line="${line}"]`);
    if (!input || input.checked === was) return;
    // The box is a new one, already ticked or not. Shown as it was first, it changes like any other.
    input.checked = was;
    void getComputedStyle(input, "::before").opacity;
    void getComputedStyle(input).backgroundColor;
    input.checked = !was;
  }, [html]);

  const follow = (event: MouseEvent) => {
    const target = event.target as Element;
    const link = target.closest("a");
    const line = target.getAttribute("data-line");
    // There is nothing to look at in one that is missing: it is text like the rest.
    const picture = target.closest<HTMLImageElement>(":not(.missing-picture) > img");
    if (!link && line === null && !picture) return;
    // Not a click on the card, and never the window leaving the app.
    event.stopPropagation();
    if (line !== null) {
      // The file decides what is ticked.
      event.preventDefault();
      ticked.current = document.activeElement === target ? line : null;
      // From the text: the click has already flipped the box itself.
      if (onToggle) pressed.current = { line, was: (target as HTMLInputElement).defaultChecked };
      onToggle?.(Number(line));
      return;
    }
    event.preventDefault();
    if (link) {
      const modifier = event.ctrlKey || event.metaKey;
      void openLink(link.getAttribute("href") ?? "", modifier, notePath, event.altKey ? "side" : modifier ? "tab" : "active");
    } else openLightbox(picture!.src, picture!.alt);
  };

  return (
    <div
      ref={box}
      className={cn("card-text min-w-0 break-words text-sm leading-5 [&_a]:cursor-pointer [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_img]:my-1 [&_img]:max-h-64 [&_img]:max-w-full [&_img]:cursor-zoom-in [&_img]:rounded-md [&_ol]:list-decimal [&_ol]:pl-4 [&_p+p]:mt-2 [&_pre]:overflow-x-auto [&_ul]:list-disc [&_ul]:pl-4 [&_li.task]:list-none [&_li.task]:-ml-4 [&_li.done]:text-muted-foreground [&_li.done]:line-through", className)}
      // A press on a box is not the start of a drag.
      onPointerDown={(event) => {
        if ((event.target as Element).closest("input")) event.stopPropagation();
      }}
      onClick={follow}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
