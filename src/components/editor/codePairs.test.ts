import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { codePairs } from "./codePairs";

let editor: Editor;
afterEach(() => editor.destroy());

function open(content: string) {
  editor = new Editor({ extensions: [StarterKit], content });
  editor.registerPlugin(codePairs("codeBlock"));
  editor.commands.setTextSelection(editor.state.doc.content.firstChild!.nodeSize - 1);
  return editor;
}
function type(text: string) {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, char, () => editor.state.tr));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
}
const press = (key: string) =>
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, new KeyboardEvent("keydown", { key })));
const text = () => editor.state.doc.firstChild!.textContent;

describe("codePairs", () => {
  it("closes brackets and types over the closing one", () => {
    open("<pre><code></code></pre>");
    type("f([{");
    expect(text()).toBe("f([{}])");
    type("}])");
    expect(text()).toBe("f([{}])");
  });

  it("deletes an empty pair with one Backspace", () => {
    open("<pre><code></code></pre>");
    type("(");
    expect(press("Backspace")).toBe(true);
    expect(text()).toBe("");
  });

  it("wraps a selection", () => {
    open("<pre><code>ab</code></pre>");
    editor.commands.setTextSelection({ from: 1, to: 3 });
    type("[");
    expect(text()).toBe("[ab]");
    expect(editor.state.selection).toMatchObject({ from: 2, to: 4 });
  });

  it("does not close before a word, or outside code blocks", () => {
    open("<pre><code>ab</code></pre>");
    editor.commands.setTextSelection(1);
    type("(");
    expect(text()).toBe("(ab");
    editor.destroy();
    open("<p></p>");
    type("(");
    expect(text()).toBe("(");
  });
});
