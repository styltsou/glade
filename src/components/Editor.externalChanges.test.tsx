import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { useStore } from "@/store";
import * as T from "@/lib/tabs";
import { PaneArea } from "./PaneArea";
import { TooltipProvider } from "@/components/ui/tooltip";

// CodeMirror measures text, which there is no layout for here.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

// Keep the editor lifecycle, file-change banner, panes and store real. Only
// unrelated editor tools and their browser layout dependencies are left out.
vi.mock("./editor/extensions", async () => {
  const { default: StarterKit } = await import("@tiptap/starter-kit");
  const { Markdown } = await import("tiptap-markdown");
  const { PaneNote } = await import("./editor/extensions/PaneNote");
  return { extensions: [StarterKit, Markdown, PaneNote] };
});
vi.mock("./editor/blocks/blockDragHandle", async () => {
  const { Extension } = await import("@tiptap/core");
  return { createBlockDragHandleExtension: () => ({ extension: Extension.create({ name: "testBlockControls" }) }) };
});
vi.mock("./editor/blocks/BlockHandles", () => ({ BlockHandles: () => null }));
vi.mock("./editor/PreviewRail", () => ({ PreviewRail: () => null }));
vi.mock("./editor/NoteHeader", () => ({ NoteHeader: () => null }));

let editor: Editor;
vi.mock("./editor/NoteEditor", async () => {
  const { EditorContent } = await import("@tiptap/react");
  const { RawEditor } = await import("./editor/RawEditor");
  return {
    NoteEditor: (props: { editor: Editor; isRawMode: boolean; rawContent: string; rawLoad: number; onRawChange: (value: string) => void }) => {
      editor = props.editor;
      if (props.isRawMode) return <RawEditor content={props.rawContent} load={props.rawLoad} onChange={props.onRawChange} />;
      return <EditorContent editor={props.editor} />;
    },
  };
});

const initial = useStore.getState();
const path = "/notes/loose.md";
let host: HTMLDivElement;
let root: Root;

function note(notePath: string) {
  return {
    id: notePath, path: notePath, title: "Loose note", body: "Original content",
    preview: "", tags: [], created: null, updated: null,
  };
}

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState(initial, true);
  invoke.mockReset().mockImplementation(async (command: string, args: { path: string }) => {
    if (command === "read_note") return note(args.path);
    return [];
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

async function openFile() {
  await import("./Editor");
  await act(async () => {
    await useStore.getState().applyTarget({ kind: "file", path });
    root.render(<TooltipProvider><PaneArea /></TooltipProvider>);
  });
  // Let the editor's deferred heading update settle inside act as well.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(host.textContent).toContain("Original content");
}

async function removeFile() {
  invoke.mockRejectedValue(new Error("Not found: file was moved"));
  await act(async () => {
    useStore.getState().handleExternalChange({ path, kind: "removed" });
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("deleted or moved");
}

async function clickClose() {
  const close = [...host.querySelectorAll("button")].find((button) => button.textContent === "Close");
  expect(close).toBeDefined();
  await act(async () => close!.click());
}

describe("closing a file moved outside Glade", () => {
  it("closes the only tab and shows the empty pane instead of a loading skeleton", async () => {
    await openFile();
    await removeFile();
    await clickClose();

    const state = useStore.getState();
    expect(state.tabsState.groups).toHaveLength(1);
    expect(state.tabsState.groups[0].tabs).toEqual([]);
    expect(state.activeNote).toBeNull();
    expect(host.textContent).toContain("Open a note");
    expect(host.textContent).not.toContain("Loading");
    expect(host.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("write_note", expect.anything());
  });

  it("discards unsaved edits when closing without recreating the moved file", async () => {
    await openFile();
    await act(async () => { editor.commands.insertContent("Unsaved edit "); });
    await removeFile();
    await clickClose();

    expect(useStore.getState().tabsState.groups[0].tabs).toEqual([]);
    expect(invoke).not.toHaveBeenCalledWith("write_note", expect.anything());
  });

  it("closes the missing file's pane while keeping the other pane's note", async () => {
    await openFile();
    const otherPath = "/notes/other.md";
    await act(async () => {
      await useStore.getState().openNote(otherPath, "side");
    });
    await removeFile();
    await clickClose();

    const state = useStore.getState();
    expect(state.tabsState.groups).toHaveLength(1);
    expect(T.activeTab(state.tabsState).path).toBe(otherPath);
    expect(state.activeNote?.path).toBe(otherPath);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector('[data-slot="skeleton"]')).toBeNull();
  });
});

describe("refreshing open notes after disk changes", () => {
  it("updates the open body, title, tags and properties without reopening the note", async () => {
    await openFile();
    const updated = { ...note(path), title: "New title", body: "# New title\n\nChanged on disk", tags: ["updated"], properties: { status: "changed" } };
    invoke.mockImplementation(async (command: string) => command === "read_note" ? updated : []);
    await act(async () => { useStore.getState().handleExternalChange({ path, kind: "modified" }); });
    expect(host.textContent).toContain("Changed on disk");
    expect(host.textContent).not.toContain("Original content");
    expect(useStore.getState().noteCache[path]).toMatchObject(updated);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("write_note", expect.anything());
  });

  it("updates both panes when their events arrive in one batch", async () => {
    await openFile();
    const other = "/notes/other.md";
    await act(async () => { await useStore.getState().openNote(other, "side"); });
    invoke.mockImplementation(async (command: string, args: { path: string }) => command === "read_note"
      ? { ...note(args.path), body: args.path === path ? "Updated first pane" : "Updated second pane" }
      : []);
    await act(async () => {
      useStore.getState().handleExternalChange({ path, kind: "modified" });
      useStore.getState().handleExternalChange({ path: other, kind: "modified" });
    });
    expect(host.textContent).toContain("Updated first pane");
    expect(host.textContent).toContain("Updated second pane");
  });

  it("keeps unsaved content and blocks saves immediately when disk changes", async () => {
    await openFile();
    await act(async () => { editor.commands.insertContent("My unsaved edit "); });
    invoke.mockClear();
    await act(async () => {
      useStore.getState().handleExternalChange({ path, kind: "modified" });
      window.dispatchEvent(new Event("blur"));
    });
    expect(host.textContent).toContain("My unsaved edit");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("changed on disk");
    expect(invoke).not.toHaveBeenCalledWith("write_note", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("read_note", expect.anything());
  });

  it("protects typing that happens while a reload is in flight, then loads theirs on request", async () => {
    await openFile();
    const updated = { ...note(path), body: "Changed on disk" };
    let finish!: (value: typeof updated) => void;
    invoke.mockImplementation(async (command: string) => command === "read_note" ? updated : []);
    invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { useStore.getState().handleExternalChange({ path, kind: "modified" }); });
    await act(async () => { editor.commands.insertContent("Typed during reload "); });
    await act(async () => { finish(updated); });
    expect(host.textContent).toContain("Typed during reload");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("changed on disk");
    const load = [...host.querySelectorAll("button")].find((button) => button.textContent === "Load theirs");
    await act(async () => { load!.click(); });
    expect(host.textContent).toContain("Changed on disk");
    expect(host.textContent).not.toContain("Typed during reload");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("write_note", expect.anything());
  });

  it("does not report a conflict when typing overlaps an unrelated file's refresh", async () => {
    await openFile();
    let finish!: (value: ReturnType<typeof note>) => void;
    invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { useStore.getState().handleExternalChange({ path: "/notes/other.md", kind: "modified" }); });
    await act(async () => { editor.commands.insertContent("Typing in this note "); });
    await act(async () => { finish(note(path)); });
    expect(host.textContent).toContain("Typing in this note");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("undo", () => {
  const other = "/notes/other.md";
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  const undo = () => act(async () => void editor.commands.undo());
  const writes = () => invoke.mock.calls.filter(([command]) => command === "write_note");

  beforeEach(() => {
    invoke.mockImplementation(async (command: string, args: { path: string }) => {
      if (command === "read_note") return { ...note(args.path), body: args.path === other ? "Another note" : "Original content" };
      return [];
    });
  });

  it("does not empty a note that was just opened", async () => {
    await openFile();
    await undo();
    expect(editor.getText()).toBe("Original content");
  });

  it("does not bring the previous note's text into the next one", async () => {
    await openFile();
    await act(async () => void editor.commands.insertContentAt(1, "Typed. "));
    await act(async () => void (await useStore.getState().openNote(other)));
    await settle();
    expect(editor.getText()).toBe("Another note");
    invoke.mockClear();
    await undo();
    await undo();
    expect(editor.getText()).toBe("Another note");
    act(() => root.render(null));
    expect(writes()).toEqual([]);
  });

  it("still takes back what was typed in the note", async () => {
    await openFile();
    await act(async () => void (await useStore.getState().openNote(other)));
    await settle();
    await act(async () => void editor.commands.insertContentAt(1, "Typed. "));
    expect(editor.getText()).toBe("Typed. Another note");
    await undo();
    expect(editor.getText()).toBe("Another note");
    await act(async () => void editor.commands.redo());
    expect(editor.getText()).toBe("Typed. Another note");
  });

  it("stays within the note in raw Markdown too", async () => {
    const { EditorView } = await import("@codemirror/view");
    const { undo: undoRaw } = await import("@codemirror/commands");
    const raw = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
    const undoTwice = () => act(async () => { undoRaw(raw()); undoRaw(raw()); });
    useStore.setState({ isRawMode: { [path]: true, [other]: true } });
    await openFile();
    act(() => useStore.setState({ isRawMode: { [path]: true, [other]: true } }));
    await settle();
    await undoTwice();
    expect(raw().state.doc.toString()).toBe("Original content");

    await act(async () => void (await useStore.getState().openNote(other)));
    await settle();
    expect(raw().state.doc.toString()).toBe("Another note");
    await act(async () => raw().dispatch({ changes: { from: 0, insert: "Typed. " }, userEvent: "input.type" }));
    await undoTwice();
    expect(raw().state.doc.toString()).toBe("Another note");
  });

  it("keeps the history when the note is only renamed", async () => {
    await openFile();
    await act(async () => void editor.commands.insertContentAt(1, "Typed. "));
    const renamed = "/notes/renamed.md";
    let body = "Original content";
    invoke.mockImplementation(async (command: string, args: { path: string; content: string }) => {
      if (command === "write_note") body = args.content;
      if (command === "rename_note_file") return renamed;
      return command === "read_note" ? { ...note(args.path), body } : [];
    });
    await act(async () => void (await useStore.getState().renameFile(path, "renamed")));
    await settle();
    expect(editor.getText()).toBe("Typed. Original content");
    await undo();
    expect(editor.getText()).toBe("Original content");
  });
});
