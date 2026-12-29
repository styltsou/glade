import { afterEach, beforeEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Editor } from "@tiptap/core";
import { useMarkdownFidelity } from "@/hooks/useMarkdownFidelity";
import { cardExtensions } from "./cardExtensions";

let root: Root;
let fidelity: ReturnType<typeof useMarkdownFidelity>;

beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  const Probe = () => { fidelity = useMarkdownFidelity(false); return null; };
  await act(async () => root.render(<Probe />));
});
afterEach(() => act(() => root.unmount()));

/** The description as saved after `edit`, which gets the end of its first text. */
function edited(source: string, edit?: (editor: Editor, end: number) => void) {
  const editor = new Editor({ extensions: cardExtensions, content: "" });
  editor.commands.setContent(source);
  fidelity.snapshot(editor, source);
  let end = 0;
  editor.state.doc.descendants((node, pos) => { if (!end && node.isTextblock) end = pos + 1 + node.content.size; });
  edit?.(editor, end);
  const text = fidelity.getMarkdown(editor);
  editor.destroy();
  return text;
}
const add = (editor: Editor, end: number) => editor.commands.insertContentAt(end, "X");

it("gives back what wasn't edited as it was", () => {
  for (const source of [
    "", "One\ntwo", "One\n\nTwo\n\n\nThree", "* a\n* b\n    + c", "Text\n- [x] In it\n- [ ] Not yet\n\nAfter", "a<br>b  \nc", "# Heading\n\ntext\n\n##### Small",
    "See [Big plan](<./ideas/Big plan.md>) and [[Budget|b]] #tag @{2027-01-02}", "```js\nlet a = 1\n```", "> q\n> r", "| a | b |\n|---|:-:|\n| 1 | 2 |", "![x](a.png)\n![y](b.png)", "text\n\n<!-- c -->\n\nend", "$5 and $6",
  ]) expect(edited(source)).toBe(source);
});

it("keeps each line of a paragraph that is edited on a line of its own", () => {
  expect(edited("One\ntwo\n**three**\nfour", add)).toBe("One\ntwo\n**three**\nfourX");
  expect(edited("- one\n  more\n- two", add)).toBe("- one\n  moreX\n- two");
  expect(edited("> one\n> two", add)).toBe("> one\n> twoX");
  expect(edited("a<br>b", add)).toBe("a\nbX");
  expect(edited("a<br><br>b", add)).toBe("a<br>\nbX");
});

it("writes text after a line break so that it stays text", () => {
  const lines = (text: string) => edited("One", (editor, end) => editor.chain().setTextSelection(end).setHardBreak().insertContent({ type: "text", text }).run());
  expect(lines("two")).toBe("One\ntwo");
  expect(lines("- two")).toBe("One\n\\- two");
  expect(lines("1. two")).toBe("One\n1\\. two");
  expect(lines("# two")).toBe("One\n\\# two");
  // Read again, it is what was written.
  for (const text of ["- two", "1. two", "# two", "> two", "* two"]) {
    const editor = new Editor({ extensions: cardExtensions, content: "" });
    editor.commands.setContent(lines(text));
    expect(editor.getText({ blockSeparator: "|" })).toBe(`One\n${text}`);
    editor.destroy();
  }
});

it("drops a line break with nothing after it", () => {
  expect(edited("One", (editor, end) => editor.chain().setTextSelection(end).setHardBreak().run())).toBe("One");
});
