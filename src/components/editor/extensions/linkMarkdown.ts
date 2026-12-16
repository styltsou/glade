import { defaultMarkdownSerializer } from "@tiptap/pm/markdown";
import { readableHref, wikiTarget } from "@/lib/links";
import { repairSavedUrls } from "./repairSavedUrls";
import { parseWikiLinks } from "./wikiLinks";

const link = defaultMarkdownSerializer.marks.link as any;

/**
 * A URL saved as `<https://...>` is literal. tiptap-markdown escapes it anyway,
 * writing backslashes into any URL with `_` or `*` each time a note is saved.
 *
 * Links to files are written readable (see `readableHref`).
 */
export const linkMarkdown = {
  parse: {
    setup(md: Parameters<typeof repairSavedUrls>[0]) {
      repairSavedUrls(md);
      parseWikiLinks(md);
    },
  },
  serialize: {
    ...link,
    open(state: any, mark: any, parent: any, index: number) {
      const target = wikiTarget(mark.attrs.href);
      if (target !== null) {
        let label = "";
        for (let i = index; i < parent.childCount && mark.isInSet(parent.child(i).marks); i++) label += parent.child(i).textContent;
        state.esc = (text: string) => state.inTable ? text.replace(/\|/g, "\\|") : text;
        const separator = state.inTable ? "\\|" : "|";
        return mark.attrs.wikiAlias || label !== target ? `[[${target}${separator}` : "[[";
      }
      const opened = link.open(state, mark, parent, index);
      if (state.inAutolink) state.esc = (text: string) => text;
      return opened;
    },
    close(state: any, mark: any, parent: any, index: number) {
      delete state.esc;
      if (wikiTarget(mark.attrs.href) !== null) return "]]";
      return link.close(state, { ...mark, attrs: { ...mark.attrs, href: readableHref(mark.attrs.href) } }, parent, index);
    },
  },
};
