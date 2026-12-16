import { InputRule } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import type MarkdownIt from "markdown-it";
import { wikiTarget } from "@/lib/links";

function parseBody(body: string) {
  const pipe = body.indexOf("|");
  const target = pipe < 0 ? body : body.slice(0, pipe);
  const label = pipe < 0 ? target : body.slice(pipe + 1);
  if (!target.trim() || !label || /[\[\]\r\n|]/.test(label)) return null;
  return { href: `[[${target}]]`, label, wikiAlias: pipe >= 0 };
}

const installed = new WeakSet<MarkdownIt>();

export function parseWikiLinks(md: MarkdownIt): void {
  if (installed.has(md)) return;
  installed.add(md);
  md.inline.ruler.before("link", "wiki_link", (state, silent) => {
    // Markdown-it probes link labels in silent mode; a wiki-looking label
    // must not make its enclosing standard Markdown link disappear.
    if (silent) return false;
    const start = state.pos;
    // Markdown-it 14 exposes linkLevel; its current DefinitelyTyped declaration omits it.
    const { linkLevel } = state as typeof state & { linkLevel: number };
    if (linkLevel || !state.src.startsWith("[[", start) || /[!\[]/.test(state.src[start - 1] ?? "")) return false;
    const end = state.src.indexOf("]]", start + 2);
    if (end < 0 || state.src[end + 2] === "(") return false;
    const body = state.src.slice(start + 2, end);
    if (/[\[\]\r\n]/.test(body)) return false;
    const parsed = parseBody(body);
    if (!parsed) return false;
    const open = state.push("link_open", "a", 1);
    open.attrSet("href", parsed.href);
    open.attrSet("data-wiki-alias", String(parsed.wikiAlias));
    state.push("text", "", 0).content = parsed.label;
    state.push("link_close", "a", -1);
    state.pos = end + 2;
    return true;
  });
}

export const WikiAwareLink = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      wikiAlias: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-wiki-alias") === "true",
        renderHTML: (attrs) => wikiTarget(attrs.href ?? "") ? { "data-wiki-alias": String(attrs.wikiAlias) } : {},
      },
    };
  },

  addInputRules() {
    return [new InputRule({
      find: /(?<!!|\[)\[\[([^\[\]\r\n]+)\]\]$/,
      handler: ({ state, range, match }) => {
        const parsed = parseBody(match[1]);
        if (!parsed || state.selection.$from.parent.type.spec.code || state.selection.$from.marks().some((m) => m.type.spec.code)) return null;
        const start = state.doc.resolve(range.from);
        const before = state.doc.textBetween(start.start(), range.from);
        if ((/\\+$/.exec(before)?.[0].length ?? 0) % 2 === 1) return null;
        const marks = state.selection.$from.marks().filter((m) => m.type.name !== "link");
        state.tr.replaceWith(range.from, range.to, state.schema.text(parsed.label, [...marks, this.type.create(parsed)]));
      },
    })];
  },
});
