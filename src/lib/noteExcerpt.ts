import MarkdownIt from "markdown-it";
import { parseWikiLinks } from "@/components/editor/extensions/wikiLinks";
import { displayImageSrc } from "@/components/editor/extensions/LocalImage";
import { parseEmbeds } from "./embeds";
import { parseMath } from "./math";
import { renderMath } from "./renderMath";
import { splitNoteTitle } from "./noteTitle";

/*
 * The start of a note as inert HTML that looks like the note does in the editor:
 * no raw HTML, network images, navigable links or working checkboxes.
 */

// HTML is parsed so that its tags don't show as text; the rules below drop them.
const markdown = new MarkdownIt({ html: true, linkify: false });
parseWikiLinks(markdown);
parseEmbeds(markdown);
parseMath(markdown);

const { escapeHtml } = markdown.utils;
const { rules } = markdown.renderer;

markdown.core.ruler.after("inline", "excerpt_tasks", (state) => {
  state.tokens.forEach((token, i) => {
    if (token.type !== "inline" || state.tokens[i - 1]?.type !== "paragraph_open" || state.tokens[i - 2]?.type !== "list_item_open") return;
    const box = /^\[([ xX])\](?:\s+|$)/.exec(token.content);
    const first = token.children?.[0];
    if (!box || first?.type !== "text") return;
    first.content = first.content.slice(3).trimStart();
    const input = new state.Token("excerpt_task", "", 0);
    input.meta = { done: box[1] !== " " };
    token.children!.unshift(input);
    state.tokens[i - 2].attrJoin("class", input.meta.done ? "task done" : "task");
  });
});
rules.excerpt_task = (tokens, i) => `<span class="task-box"${tokens[i].meta.done ? " data-checked" : ""}></span>`;

rules.link_open = () => '<span class="excerpt-link">';
rules.link_close = () => "</span>";

// A box of its own, which cuts off the columns that don't fit.
rules.table_open = () => '<div class="excerpt-table"><table>';
rules.table_close = () => "</table></div>";

rules.html_inline = (tokens, i) => (/^<br\b/i.test(tokens[i].content) ? "<br>" : "");
rules.html_block = (tokens, i) => {
  // A parsed document runs no scripts and loads nothing.
  const { body } = new DOMParser().parseFromString(tokens[i].content, "text/html");
  body.querySelectorAll("script, style").forEach((el) => el.remove());
  const text = body.textContent?.trim();
  return text ? `<p>${escapeHtml(text)}</p>` : "";
};

rules.image = (tokens, i, _options, env) => {
  const token = tokens[i];
  const src = env.notePath ? displayImageSrc(token.attrGet("src"), env.notePath) : null;
  // Only files on disk: listing a folder must not reach the network.
  if (!src || !/^(?:glade-img:|http:\/\/glade-img\.localhost\/)/.test(src)) return escapeHtml(token.content);
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(token.content)}" loading="lazy" draggable="false">`;
};

const fence = rules.fence!;
rules.fence = (tokens, i, options, env, self) =>
  // Drawn as a diagram in the note; its source would say little here.
  tokens[i].info.trim().split(/\s+/)[0] === "mermaid" ? "<p>Diagram</p>" : fence(tokens, i, options, env, self);

const math = (tag: "div" | "span", tex: string, display: boolean) => {
  const html = renderMath(tex, display)?.html;
  return `<${tag} data-math>${html ?? `<code>${escapeHtml(tex.trim())}</code>`}</${tag}>`;
};
rules.math_block = (tokens, i) => math("div", tokens[i].content, true);
rules.math_inline = (tokens, i) => math("span", tokens[i].content, tokens[i].markup === "$$");

/** HTML for a note's text, without its title. Local images show when `notePath` is given. */
export function renderExcerpt(source: string, notePath?: string): string {
  return markdown.render(splitNoteTitle(source).body, { notePath }).trim();
}
