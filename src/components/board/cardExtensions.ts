import type { AnyExtension } from "@tiptap/core";
import HardBreak from "@tiptap/extension-hard-break";
import { extensions } from "@/components/editor/extensions";
import { ownTitle } from "./covers";

/** What a card can't show once it is written, or that is about a whole note. */
const NOT_IN_CARDS = ["ai", "kanban", "table", "diagram", "math"];

/**
 * In a card, as in the Obsidian Kanban plugin, a line break in the file is one on screen.
 * It is written back as just that, and not as a note's backslash and line break.
 */
const CardBreak = HardBreak.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any, parent: any, index: number) {
          let next = index + 1;
          while (next < parent.childCount && parent.child(next).type === node.type) next++;
          // Breaks that end a block show nothing.
          if (next === parent.childCount) return;
          if (state.inTable) return state.write("<br>");
          // Several in a row would be a blank line, which starts another paragraph.
          if (index + 1 < next) return state.write("<br>");
          state.write("\n");
          if (!parent.child(next).isText) return;
          // The text after it starts a line, where a dash or a number would become a list.
          const { esc } = state;
          state.esc = (text: string) => {
            state.esc = esc;
            return esc.call(state, text, true);
          };
        },
      },
    };
  },
});

/** The note editor's own extensions, for the text of a card. */
export const cardExtensions: AnyExtension[] = [
  ...extensions.map((extension): AnyExtension => {
    const { name, options } = extension as AnyExtension;
    const change = (next: object) => (extension as AnyExtension).configure({ ...options, ...next });
    if (name === "starterKit") return change({ hardBreak: false });
    if (name === "markdown") return change({ breaks: true });
    if (name === "image") return change({ readTitle: ownTitle, nameMissing: true });
    if (name === "slashCommands") return change({ omit: NOT_IN_CARDS });
    if (name === "placeholder") {
      return change({
        placeholder: ({ editor, node }: any) => {
          if (node.type.name === "heading") return `Heading ${node.attrs.level}`;
          if (node.type.name !== "paragraph" || node.textContent) return "";
          return editor.isEmpty ? "Type '/' for blocks or '@' to mention" : "Type '/' for blocks";
        },
      });
    }
    return extension as AnyExtension;
  }),
  CardBreak,
];
