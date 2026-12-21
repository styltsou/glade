import { Editor } from "@tiptap/core";
import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import type { VaultEntry } from "@/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []), convertFileSrc: (p: string) => p }));

import { extensions } from "../extensions";
import { registerSuggestionCallbacks, type SuggestionItem } from "../noteLinking";

const editors: Editor[] = [];
const initialEntries = useStore.getState().entries;
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useStore.setState({ entries: initialEntries });
});

function make(content = "") {
  const editor = new Editor({ element: document.createElement("div"), extensions, content });
  editors.push(editor);
  return editor;
}

function type(editor: Editor, text: string): void {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    if (!editor.view.someProp("handleTextInput", (handler) => handler(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)))) {
      editor.view.dispatch(editor.state.tr.insertText(ch));
    }
  }
}

const save = (editor: Editor): string => (editor.storage as any).markdown.getMarkdown();
const links = (editor: Editor) => [...editor.view.dom.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);

const entry = (path: string, name: string, children?: VaultEntry[]): VaultEntry => ({
  id: path, path, name, children: children ?? [], is_dir: !!children, modified: null, created_at: null, tags: [],
});

it.each([
  ["[[", "[[../reference/api.md|API Guide]]"],
  ["@", "[API Guide](../reference/api.md)"],
])("selects a specific titled note using %s", async (trigger, markdown) => {
  useStore.setState({ entries: [
    entry("work", "work", [entry("work/api.md", "API Guide")]),
    entry("reference", "reference", [entry("reference/api.md", "API Guide")]),
  ] });
  const editor = make();
  (editor.storage as unknown as { paneNote: { path: string } }).paneNote.path = "work/source.md";
  const update = vi.fn();
  const close = vi.fn();
  registerSuggestionCallbacks(editor, update, close);

  type(editor, trigger);
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.lastCall?.[0].items).toHaveLength(2);
  type(editor, trigger === "[[" ? "API Gu" : "API");
  await vi.waitFor(() => expect(update.mock.lastCall?.[0].query).toBe(trigger === "[[" ? "API Gu" : "API"));
  const picker = update.mock.lastCall?.[0];
  picker.command(picker.items.find((item: SuggestionItem) => item.id === "reference/api.md"));

  expect(editor.getText().trimEnd()).toBe("API Guide");
  expect(save(editor).trimEnd()).toBe(markdown);
  expect(links(make(markdown))[0][0]).toBe("API Guide");
  expect(close).toHaveBeenCalled();
});

it("keeps picker destinations relative when split panes use Windows file paths", async () => {
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
  try {
    useStore.setState({ entries: [entry("reference\\api.md", "API Guide")] });
    const editor = make();
    (editor.storage as unknown as { paneNote: { path: string } }).paneNote.path = "work\\source.md";
    const update = vi.fn();
    registerSuggestionCallbacks(editor, update, vi.fn());
    type(editor, "[[API");
    await vi.waitFor(() => expect(update.mock.lastCall?.[0].query).toBe("API"));
    const picker = update.mock.lastCall?.[0];
    picker.command(picker.items[0]);
    expect(save(editor).trimEnd()).toBe("[[../reference/api.md|API Guide]]");
  } finally {
    platform.mockRestore();
  }
});

it("keeps hand-written wiki links and closes the picker when the brackets close", async () => {
  const editor = make();
  const update = vi.fn();
  const close = vi.fn();
  registerSuggestionCallbacks(editor, update, close);
  type(editor, "[[Plan");
  await vi.waitFor(() => expect(update.mock.lastCall?.[0].query).toBe("Plan"));
  type(editor, "]]");
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  expect(save(editor)).toBe("[[Plan]]");
});

it.each([
  ["[[Note name]]", "Note name", "[[Note name]]"],
  ["[[folder/Note.md]]", "folder/Note.md", "[[folder/Note.md]]"],
  ["[[Note#Heading|label]]", "label", "[[Note#Heading]]"],
  ["[[Σημειώσεις 🚀|My notes]]", "My notes", "[[Σημειώσεις 🚀]]"],
  ["[[50% off?]]", "50% off?", "[[50% off?]]"],
  ["[[Note|Note]]", "Note", "[[Note]]"],
  ["[[a_*_b|a *literal* label]]", "a *literal* label", "[[a_*_b]]"],
])("opens and saves %s as a wiki link", (source, label, href) => {
  const editor = make(source);
  expect(links(editor)).toEqual([[label, href]]);
  expect(save(editor)).toBe(source);
  expect(links(make(save(editor)))).toEqual([[label, href]]);
});

it("keeps wiki syntax when its paragraph is edited", () => {
  const editor = make("See [[Plan]] and [[folder/Other|another note]].");
  editor.commands.insertContentAt(editor.state.doc.content.size - 1, " More.");
  expect(save(editor)).toBe("See [[Plan]] and [[folder/Other|another note]]. More.");
});

it("saves an edited link label as an alias", () => {
  const editor = make("[[Plan]]");
  editor.commands.insertContentAt(3, " new");
  expect(save(editor)).toBe("[[Plan|Pl newan]]");
  expect(links(make(save(editor)))).toEqual([["Pl newan", "[[Plan]]"]]);
});

it("supports wiki aliases in table cells", () => {
  const source = "| Link |\n| --- |\n| [[Plan\\|the plan]] |";
  const editor = make(source);
  expect(links(editor)).toEqual([["the plan", "[[Plan]]"]]);
  expect(save(editor)).toContain("[[Plan\\|the plan]]");
  expect(links(make(save(editor)))).toEqual(links(editor));
});

it.each([
  "`[[Plan]]`", "```\n[[Plan]]\n```", String.raw`\[[Plan]]`, "![[Plan]]", "[[[Plan]]]",
  "[[]]", "[[ |label]]", "[[Plan|]]", "[[Plan|a|b]]", "[[Plan\nother]]",
])("leaves %s unlinked", (source) => expect(links(make(source))).toEqual([]));

it("keeps normal Markdown links and their labels", () => {
  const editor = make("[a [[Plan]] label](other.md) and [web](https://example.com)");
  expect(links(editor)).toEqual([["a [[Plan]] label", "other.md"], ["web", "https://example.com"]]);
});

it("links wiki syntax as it is typed, leaving following text outside the link", () => {
  const editor = make();
  type(editor, "See [[Plan|the plan]] next");
  expect(links(editor)).toEqual([["the plan", "[[Plan]]"]]);
  expect(save(editor)).toBe("See [[Plan|the plan]] next");
});

it.each([String.raw`\[[Plan]]`, "![[Plan]]", "[[[Plan]]]", "[[Plan|]]"])("keeps %s unlinked while typing", (source) => {
  const editor = make();
  type(editor, source);
  expect(links(editor)).toEqual([]);
});

it("keeps typed wiki syntax inside code literal", () => {
  const editor = make("```\n\n```");
  editor.commands.setTextSelection(1);
  type(editor, "[[Plan]]");
  expect(links(editor)).toEqual([]);
  expect(editor.state.doc.textContent).toBe("[[Plan]]");
});

it("parses wiki links on paste", () => {
  const editor = make();
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: (type: string) => type === "text/plain" ? "[[Plan|the plan]]" : "", files: [], items: [], types: ["text/plain"] } });
  editor.view.dom.dispatchEvent(event);
  expect(links(editor)).toEqual([["the plan", "[[Plan]]"]]);
  expect(save(editor)).toBe("[[Plan|the plan]]");
});
