import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { applyAssistantEdit, proposalIsCurrent, type AssistantSnapshot } from "./assistant";
import { createFidelity, serializeWithFidelity } from "./markdownFidelity";
import { isEmptyParagraph } from "./trailingBlanks";

vi.mock("@/store", () => ({ useStore: { getState: () => ({ target: null }) } }));
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function base(editor: Editor): AssistantSnapshot {
  return { scope: "folder:/notes", path: "note.md", title: "Note", content: "source", document: JSON.stringify(editor.state.doc.toJSON()), from: 1, to: 1, selected: "", editable: true, raw: false, blocked: false };
}

describe("assistant edit acceptance", () => {
  it("changes only the captured range, preserves untouched Markdown bytes and undoes once", () => {
    const source = "## Keep  this\r\n\r\nAn old sentence.\r\n\r\n* Leave this item\r\n";
    const editor = new Editor({ extensions: [StarterKit.configure({ trailingNode: false }), Markdown], content: source });
    editors.push(editor);
    const nodes = () => { const values: typeof editor.state.doc[] = []; editor.state.doc.forEach((node) => values.push(node)); return values; };
    const original = nodes();
    const fidelity = createFidelity(source, original, isEmptyParagraph)!;
    expect(fidelity).not.toBeNull();
    const snapshot = base(editor);
    editor.state.doc.descendants((node, position) => {
      if (node.isText && node.text?.includes("old")) { snapshot.from = position + node.text.indexOf("old"); snapshot.to = snapshot.from + 3; }
    });
    expect(applyAssistantEdit(editor, snapshot, "clearer")).toBe(true);
    expect(nodes()[0]).toBe(original[0]);
    expect(nodes()[2]).toBe(original[2]);
    const serializer = (editor.storage as unknown as { markdown: { serializer: { serialize(node: unknown): string } } }).markdown.serializer;
    const saved = serializeWithFidelity(fidelity, nodes(), (node) => serializer.serialize(editor.schema.topNodeType.create(null, node as typeof editor.state.doc)), isEmptyParagraph);
    expect(saved).toContain("## Keep  this\r\n");
    expect(saved).toContain("* Leave this item\r\n");
    expect(editor.state.doc.textContent).toContain("An clearer sentence.");
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(editor.schema.nodeFromJSON(JSON.parse(snapshot.document)))).toBe(true);
  });

  it("does not treat raw HTML in model output as executable markup", () => {
    const editor = new Editor({ extensions: [StarterKit, Markdown.configure({ html: true })], content: "Original" });
    editors.push(editor);
    applyAssistantEdit(editor, base(editor), '<script>alert("bad")</script>');
    expect(editor.state.doc.textContent).toContain("<script>");
    expect(editor.view.dom.querySelector("script")).toBeNull();
  });

  it("rejects a proposal after typing, a rename, raw-mode switch, or an external conflict", () => {
    const editor = new Editor({ extensions: [StarterKit, Markdown], content: "Text" });
    editors.push(editor);
    const snapshot = base(editor);
    expect(proposalIsCurrent(snapshot, { ...snapshot, from: 3, to: 3 })).toBe(true);
    for (const changed of [{ content: "changed" }, { path: "renamed.md" }, { scope: "folder:/other" }, { raw: true }, { blocked: true }, { document: "different" }]) {
      expect(proposalIsCurrent(snapshot, { ...snapshot, ...changed })).toBe(false);
    }
  });
});

