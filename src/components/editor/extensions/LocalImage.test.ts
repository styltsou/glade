import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { LocalImage, restoreImageSrc } from "./LocalImage";
import { PaneNote } from "./PaneNote";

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
