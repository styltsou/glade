import type { EditorState, Transaction } from "@tiptap/pm/state";

/**
 * Forget what can be undone and redone. The document, the selection and every other plugin
 * stay as they are, which making a new editor state would not leave alone.
 *
 * The history plugin takes a whole new history from its own transactions (it is how undo and
 * redo work), so this hands it the empty one it starts with. Null without that plugin.
 */
export function forgetHistory(state: EditorState): Transaction | null {
  const history = state.plugins.find((plugin) => (plugin as unknown as { key: string }).key.startsWith("history$"));
  const empty = history?.spec.state?.init.call(history, {}, state);
  return history && empty ? state.tr.setMeta(history, { redo: false, historyState: empty }) : null;
}
