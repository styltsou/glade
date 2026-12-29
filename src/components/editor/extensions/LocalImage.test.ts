import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { LocalImage, restoreImageSrc } from "./LocalImage";
import { PaneNote } from "./PaneNote";
import { extensions } from "../extensions";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []), convertFileSrc: (path: string) => `glade-img://localhost/${path}` }));
const initial = useStore.getState();
let editor: Editor;

beforeEach(() => {
  useStore.setState({ ...initial, target: { kind: "folder", path: "/notes" } }, true);
  editor = new Editor({ extensions: [StarterKit, PaneNote, LocalImage.configure({ inline: true })], content: '<p><img src="picture.png"><img src="https://example.com/remote.png"></p>' });
  (editor.storage as unknown as { paneNote: { path: string } }).paneNote.path = "from.md";
});
afterEach(() => { editor.destroy(); useStore.setState(initial, true); });

it("leaves images alone when only notes changed, such as after a save or a tree refresh", () => {
  const src = () => editor.view.dom.querySelector("img:not(.ProseMirror-separator)")!.getAttribute("src");
  const first = src();
  useStore.setState((state) => ({ filesVersion: state.filesVersion + 1, savedVersion: state.savedVersion + 1 }));
  expect(src()).toBe(first);
});

it("reloads local image bytes after an image changed while preserving the document source", () => {
  const before = editor.state.doc.toJSON();
  useStore.getState().assetsChanged();
  const images = editor.view.dom.querySelectorAll("img:not(.ProseMirror-separator)");
  expect(images[0].getAttribute("src")).toBe("glade-img://localhost//notes/picture.png?glade_version=1");
  expect(images[1].getAttribute("src")).toBe("https://example.com/remote.png");
  expect(editor.state.doc.toJSON()).toEqual(before);
  expect(restoreImageSrc(images[0].getAttribute("src"))).toBe("/notes/picture.png");
  expect(restoreImageSrc("https://example.com/image.png?glade_version=1")).toBe("https://example.com/image.png?glade_version=1");
});

it("shows no native tooltip for a title, and keeps it in what is saved", () => {
  editor.commands.setContent('<p><img src="picture.png" title="The old town"></p>');
  const image = editor.view.dom.querySelector("img")!;
  expect(image.title).toBe("");
  expect(image.dataset.title).toBe("The old town");
  expect(editor.getHTML()).toContain('title="The old town"');
  expect(editor.getHTML()).not.toContain("data-title");
});

const make = (content: string) => {
  editor.destroy();
  editor = new Editor({ element: document.createElement("div"), extensions, content });
  (editor.storage as any).paneNote.path = "sub/from.md";
  editor.view.dispatch(editor.state.tr.setMeta("localImagesChanged", true));
  return editor;
};
const save = () => (editor.storage as any).markdown.getMarkdown();
const image = () => editor.view.dom.querySelector<HTMLImageElement>("img:not(.ProseMirror-separator)")!;
const type = (text: string) => {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)))) editor.view.dispatch(editor.state.tr.insertText(char, from, to));
  }
};

describe("embedded pictures", () => {
  it("asks for the file by its name, from the note's folder, and are written as they were", () => {
    make("![[Pasted image 1.png|A view|200]]");
    expect(image().getAttribute("src")).toBe("glade-img://localhost//notes/sub?embed=Pasted%20image%201.png");
    expect(image().getAttribute("width")).toBe("200");
    expect(image().alt).toBe("A view");
    useStore.getState().assetsChanged();
    expect(image().getAttribute("src")).toBe("glade-img://localhost//notes/sub?embed=Pasted%20image%201.png&glade_version=1");
    // Also when the block they are in is edited.
    editor.commands.insertContentAt(1, "See ");
    expect(save()).toBe("See ![[Pasted image 1.png|A view|200]]");
  });

  it("survive being copied, and an edit in a table", () => {
    const html = make("![[a.png|200]]").getHTML();
    make("");
    editor.commands.insertContent(html);
    expect(save()).toBe("![[a.png|200]]");
    make("| h |\n| --- |\n| ![[a.png\\|200]] |");
    editor.commands.insertContentAt(4, "x");
    expect(save()).toContain("| ![[a.png\\|200]] |");
  });

  it("appear when typed, but not in code or for a note", () => {
    make("");
    type("See ![[a b.png|200]] here");
    expect(save()).toBe("See ![[a b.png|200]] here");
    expect(image()).not.toBeNull();
    make("");
    type("![[Plan]]");
    expect(image()).toBeNull();
    make("```\n\n```");
    editor.commands.setTextSelection(1);
    type("![[a.png]]");
    expect(image()).toBeNull();
  });
});

describe("pictures typed as Markdown", () => {
  it.each([
    ["![](photo.png)", "![](photo.png)"],
    ["See ![A cat](files/photo.png)", "See ![A cat](files/photo.png)"],
    ['![A cat](photo.png "The old town")', '![A cat](photo.png "The old town")'],
    ["![](my photo.png)", "![](my%20photo.png)"],
    ['![x](files/Anna\'s old photo (1).PNG "Two words")', '![x](files/Anna\'s%20old%20photo%20\\(1\\).PNG "Two words")'],
    ["![](<my photo.png>)", "![](my%20photo.png)"],
    ["![](https://example.com/picture)", "![](https://example.com/picture)"],
  ])("turns %s into one, and saves it as Markdown other apps read", (text, saved) => {
    make("");
    type(text);
    expect(editor.view.dom.querySelectorAll("img:not(.ProseMirror-separator)")).toHaveLength(1);
    expect(save()).toBe(saved);
    // What is saved reads as the same picture.
    const src = image().getAttribute("src");
    make(save());
    expect(image().getAttribute("src")).toBe(src);
  });

  it.each([
    "![note](see below)",
    "![](a.png and more)",
    "\\![](a.png)",
    "a![](a.png)",
  ])("leaves %s as text", (text) => {
    make("");
    type(text);
    expect(editor.view.dom.querySelector("img:not(.ProseMirror-separator)")).toBeNull();
  });

  it("takes only the one just typed, and none in code", () => {
    make("");
    type("![a](no good) and ![b](b.png)");
    expect(image().alt).toBe("b");
    make("```\n\n```");
    editor.commands.setTextSelection(1);
    type("![](my photo.png)");
    expect(editor.view.dom.querySelector("img")).toBeNull();
  });
});
