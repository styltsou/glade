import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, open } = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));

import { extensions } from "../extensions";
import { insertImages, pickImage } from "@/lib/insertImage";
import { moveImage } from "../blocks/imagePointerDrag";
import { useStore } from "@/store";

const initial = useStore.getState();
const editors: Editor[] = [];
beforeEach(() => {
  invoke.mockReset().mockResolvedValue([]);
  useStore.setState({ ...initial, target: { kind: "folder", path: "/notes" } } as never, true);
});
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useStore.setState(initial, true);
});

function load(content: string) {
  const editor = new Editor({ element: document.createElement("div"), extensions, content });
  editors.push(editor);
  return editor;
}
const save = (editor: Editor): string => (editor.storage as any).markdown.getMarkdown();
const images = (editor: Editor) => Array.from(editor.view.dom.querySelectorAll<HTMLImageElement>("img:not(.ProseMirror-separator)"));
/** Position of the image with this address. */
function at(editor: Editor, src: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs.src === src) found = pos;
  });
  return found;
}
async function loaded(editor: Editor, width: number, height: number) {
  for (const img of images(editor)) {
    Object.defineProperties(img, { naturalWidth: { value: width }, naturalHeight: { value: height } });
    img.dispatchEvent(new Event("load"));
  }
  await new Promise((done) => requestAnimationFrame(done));
}

describe("a paragraph of images", () => {
  it("is a grid once its images have loaded, and stays one line per image in the file", async () => {
    const editor = load("![](grid-a.png)\n![](grid-b.png)\n\ntext ![](grid-c.png)\n");
    expect(editor.view.dom.querySelector(".image-grid")).toBeNull();
    await loaded(editor, 900, 600);
    expect(editor.view.dom.querySelectorAll(".image-grid")).toHaveLength(1);
    expect(images(editor).map((img) => img.style.width !== "")).toEqual([true, true, false]);
    expect(save(editor)).toBe("![](grid-a.png)\n![](grid-b.png)\n\ntext ![](grid-c.png)");
  });

  it("stays a row for badges, linked images and those sized by hand", async () => {
    const badges = load("![](badge-a.svg) ![](badge-b.svg)\n");
    await loaded(badges, 90, 20);
    const linked = load("[![](l-a.png)](https://x.com) [![](l-b.png)](https://x.com)\n");
    await loaded(linked, 900, 600);
    const sized = load('<p><img src="s-a.png" width="100"> <img src="s-b.png" width="100"></p>\n');
    await loaded(sized, 900, 600);
    for (const editor of [badges, linked, sized]) expect(editor.view.dom.querySelector(".image-grid")).toBeNull();
  });

  it("is one with embedded pictures as well, alone or beside ordinary ones", async () => {
    const source = "![[grid-d.png]]\n![](grid-e.png)\n![[files/grid-f.png|A view]]";
    const editor = load(source);
    await loaded(editor, 900, 600);
    expect(editor.view.dom.querySelectorAll(".image-grid")).toHaveLength(1);
    expect(images(editor).every((img) => img.style.width !== "")).toBe(true);
    // Moved within it, and out of it.
    editor.view.dispatch(moveImage(editor.state, at(editor, "[[grid-d.png]]"), editor.state.doc.child(0).nodeSize - 1)!);
    expect(save(editor)).toBe("![](grid-e.png)\n![[files/grid-f.png|A view]]\n![[grid-d.png]]");
    editor.view.dispatch(moveImage(editor.state, at(editor, "[[grid-d.png]]"), 0)!);
    expect(save(editor)).toBe("![[grid-d.png]]\n\n![](grid-e.png)\n![[files/grid-f.png|A view]]");
  });

  it("leaves embedded pictures with a size at that size, until one is moved into a grid", async () => {
    const sized = load("![[grid-g.png|200]]\n![[grid-h.png|200]]");
    await loaded(sized, 900, 600);
    expect(sized.view.dom.querySelector(".image-grid")).toBeNull();
    const editor = load("![[grid-i.png|A view|200x100]]\n\n![](grid-j.png)\n![](grid-k.png)");
    editor.view.dispatch(moveImage(editor.state, 1, editor.state.doc.content.size - 1)!);
    expect(save(editor)).toBe("![](grid-j.png)\n![](grid-k.png)\n![[grid-i.png|A view]]");
    // Nor does one sized by hand leave an empty line behind.
    const byHand = load('<img src="grid-l.png" width="200">\n\n![](grid-m.png)\n![](grid-n.png)');
    byHand.view.dispatch(moveImage(byHand.state, 1, byHand.state.doc.content.size - 1)!);
    expect(save(byHand)).toBe("![](grid-m.png)\n![](grid-n.png)\n![](grid-l.png)");
  });

  it("keeps its lines in a quote and a list, and one line in a table", () => {
    for (const source of ["> ![](a.png)\n> ![](b.png)", "- ![](a.png)\n  ![](b.png)", "| h |\n| --- |\n| ![](a.png) ![](b.png) |"]) {
      expect(save(load(source)).trim()).toBe(source);
    }
  });

  it("loses one image to each Backspace and Delete, with its space", () => {
    const editor = load("![](a.png)\n![](b.png)\n![](c.png)\n");
    editor.commands.setTextSelection(at(editor, "c.png"));
    editor.commands.keyboardShortcut("Backspace");
    expect(save(editor)).toBe("![](a.png)\n![](c.png)");
    editor.commands.keyboardShortcut("Delete");
    expect(editor.state.doc.firstChild!.childCount).toBe(1);
    expect(save(editor)).toBe("![](a.png)");
  });
});

describe("adding images", () => {
  const pair = [{ src: "x.png", alt: "" }, { src: "y.png", alt: "" }];

  it("puts several in one grid", () => {
    const editor = load("text\n");
    insertImages(editor, pair, editor.state.doc.content.size);
    expect(save(editor)).toBe("text\n\n![](x.png)\n![](y.png)");
  });

  it("adds to the grid the caret is in, but not to a lone image", () => {
    const grid = load("![](a.png)\n![](b.png)\n");
    grid.commands.setTextSelection(at(grid, "b.png") + 1);
    insertImages(grid, [pair[0]]);
    expect(save(grid)).toBe("![](a.png)\n![](b.png)\n![](x.png)");
    const lone = load("![](a.png)\n");
    lone.commands.setTextSelection(at(lone, "a.png") + 1);
    insertImages(lone, [pair[0]]);
    expect(save(lone)).toBe("![](a.png)\n\n![](x.png)");
  });

  it("joins the image they are dropped beside, unless the note changed meanwhile", () => {
    const line = { left: 0, top: 0, width: 0, height: 0 };
    const editor = load("![](a.png)\n");
    insertImages(editor, pair, 0, { at: at(editor, "a.png"), line });
    expect(save(editor)).toBe("![](x.png)\n![](y.png)\n![](a.png)");
    const other = load("text\n");
    insertImages(other, pair, other.state.doc.content.size, { at: 2, line });
    expect(save(other)).toBe("text\n\n![](x.png)\n![](y.png)");
  });

  it("lets the image command pick several files", async () => {
    open.mockResolvedValue(["/notes/one.png", "/notes/two.png"]);
    const editor = load("");
    await pickImage(editor, "note.md");
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ multiple: true }));
    expect(save(editor)).toBe("![one](one.png)\n![two](two.png)");
  });
});

describe("moving an image", () => {
  const move = (source: string, src: string, to: (editor: Editor) => number) => {
    const editor = load(source);
    const tr = moveImage(editor.state, at(editor, src), to(editor));
    if (tr) editor.view.dispatch(tr);
    return tr ? save(editor) : null;
  };

  it("beside another makes a grid, and its old paragraph goes", () => {
    const source = "![](a.png)\n\ntext\n\n![](b.png)\n";
    expect(move(source, "b.png", (e) => at(e, "a.png") + 1)).toBe("![](a.png)\n![](b.png)\n\ntext");
    expect(move(source, "a.png", (e) => at(e, "b.png"))).toBe("text\n\n![](a.png)\n![](b.png)");
  });

  it("within a grid changes the order", () => {
    const source = "![](a.png)\n![](b.png)\n![](c.png)\n";
    expect(move(source, "c.png", (e) => at(e, "a.png"))).toBe("![](c.png)\n![](a.png)\n![](b.png)");
    expect(move(source, "a.png", (e) => at(e, "b.png") + 1)).toBe("![](b.png)\n![](a.png)\n![](c.png)");
  });

  it("between blocks gives it its own paragraph", () => {
    expect(move("text\n\n![](a.png)\n![](b.png)\n", "b.png", () => 0)).toBe("![](b.png)\n\ntext\n\n![](a.png)");
  });

  it("does nothing where it already is", () => {
    expect(move("![](a.png)\n![](b.png)\n", "a.png", (e) => at(e, "b.png"))).toBeNull();
    expect(move("![](a.png)\n![](b.png)\n", "b.png", (e) => at(e, "a.png") + 1)).toBeNull();
    expect(move("![](a.png)\n\ntext\n", "a.png", () => 0)).toBeNull();
  });
});
