import { keydownHandler } from "@tiptap/pm/keymap";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";

const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const CLOSERS = Object.values(PAIRS);

/** Closes brackets as they are typed inside code blocks. */
export function codePairs(codeBlock: string): Plugin {
  const inCode = ({ selection }: EditorState) =>
    selection.$from.parent.type.name === codeBlock && selection.$from.sameParent(selection.$to);
  const around = ({ selection }: EditorState) => {
    const { $from, $to } = selection;
    const text = $from.parent.textContent;
    return { before: text.charAt($from.parentOffset - 1), after: text.charAt($to.parentOffset) };
  };

  const backspace = keydownHandler({
    Backspace: (state, dispatch) => {
      const { from, empty } = state.selection;
      const { before, after } = around(state);
      if (!empty || !inCode(state) || !after || PAIRS[before] !== after) return false;
      dispatch?.(state.tr.delete(from - 1, from + 1));
      return true;
    },
  });

  return new Plugin({
    props: {
      handleKeyDown: backspace,
      handleTextInput(view, from, to, typed) {
        const { state } = view;
        if (!inCode(state) || from !== state.selection.from || to !== state.selection.to) return false;
        const { after } = around(state);
        if (from === to && CLOSERS.includes(typed) && after === typed) {
          view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from + 1)));
          return true;
        }
        const close = PAIRS[typed];
        // Before a word, the bracket is more likely meant to be closed by hand.
        if (!close || (from === to && after && !/[\s)\]},.;:]/.test(after))) return false;
        const tr = state.tr.insertText(close, to).insertText(typed, from);
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1, to + 1)));
        return true;
      },
    },
  });
}
