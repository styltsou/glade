import { Extension, Node, mergeAttributes } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";

/** An atomic reference remains attached to its note while the surrounding text is edited. */
export const ComposerMention = Node.create({
  name: "composerMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() { return { path: { default: "" }, label: { default: "" }, folder: { default: false } }; },
  parseHTML() { return [{ tag: "span[data-composer-mention]" }]; },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-composer-mention": "", class: "assistant-inline-mention", contenteditable: "false" }), `@${node.attrs.label}`];
  },
  renderText({ node }) { return `@${node.attrs.label}`; },
});

export const ComposerLimit = Extension.create({
  name: "composerLimit",
  addProseMirrorPlugins() {
    return [new Plugin({ filterTransaction: (transaction) => !transaction.docChanged || transaction.doc.textBetween(0, transaction.doc.content.size, "\n", (node) => node.type.name === "composerMention" ? `@${node.attrs.label}` : "").length <= 16000 })];
  },
});

export interface ComposerReference { path: string; label: string; folder: boolean }

export function composerReferences(editor: Editor | null): ComposerReference[] {
  const references: ComposerReference[] = [];
  editor?.state.doc.descendants((node) => {
    if (node.type.name === "composerMention") references.push({ path: node.attrs.path, label: node.attrs.label, folder: node.attrs.folder });
  });
  return references;
}

export function composerQuery(editor: Editor): { query: string; from: number; to: number } | null {
  const { $from, empty } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc");
  const match = /(?:^|\s)@([^\s@\ufffc]*)$/.exec(before);
  return match ? { query: match[1], from: $from.pos - match[1].length - 1, to: $from.pos } : null;
}
