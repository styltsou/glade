import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { NEW_BOARD_BODY } from "@/lib/board";
import { PaneArea } from "./PaneArea";
import { TooltipProvider } from "@/components/ui/tooltip";

// CodeMirror measures text, which there is no layout for here.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

// The editor's saving and loading, the board view and the store are real.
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
vi.mock("./editor/NoteEditor", async () => {
  const { EditorContent } = await import("@tiptap/react");
  const { RawEditor } = await import("./editor/RawEditor");
  return {
    NoteEditor: (props: any) => (
      <>
        {props.notice && <p role="status">{props.notice}</p>}
        {props.board || (props.isRawMode
          ? <RawEditor content={props.rawContent} load={props.rawLoad} onChange={props.onRawChange} />
          : <EditorContent editor={props.editor} />)}
      </>
    ),
  };
});

const initial = useStore.getState();
const path = "/notes/board.md";
const boardProperty = { status: "ok", yaml: "kanban-plugin: board\n", entries: [{ key: "kanban-plugin", value: "board", raw: "kanban-plugin: board", editable: true }] };
let disk: { body: string; properties: unknown };
let writes: string[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState(initial, true);
  disk = { body: "\n## Todo\n\n- [ ] First\n\n## Done\n\n**Complete**\n", properties: boardProperty };
  writes = [];
  invoke.mockReset().mockImplementation(async (command: string, args: any) => {
    if (command === "read_note") return { id: path, path, title: "board", preview: "", tags: [], created: null, updated: null, ...disk };
    if (command === "write_note") {
      writes.push(args.content);
      disk = { ...disk, body: args.content };
    }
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

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function openFile() {
  await import("./Editor");
  await act(async () => {
    await useStore.getState().applyTarget({ kind: "file", path });
    root.render(<TooltipProvider><PaneArea /></TooltipProvider>);
  });
  await settle();
}

const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector(selector) as unknown as T;
const click = async (element: Element) => {
  await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
};
const key = async (element: EventTarget, key: string, init: KeyboardEventInit = {}) => {
  await act(async () => { element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
};
const type = async (field: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const save = () => key(window, "s", { ctrlKey: true, code: "KeyS" });
const addButton = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Add card")!;

describe("a board in a pane", () => {
  it("shows its columns and saves a checked card", async () => {
    await openFile();
    expect([...host.querySelectorAll("section")].map((s) => s.getAttribute("aria-label"))).toEqual(["Todo", "Done"]);

    await click($('[aria-label="Mark as done"]'));
    await save();
    expect(writes).toEqual(["\n## Todo\n\n- [x] First\n\n## Done\n\n**Complete**\n"]);
  });

  it("saves a card while it is being typed, and keeps adding after Enter", async () => {
    await openFile();
    await click(addButton());
    await type($('textarea[aria-label="New card"]'), "Second");
    await save();
    expect(writes[writes.length - 1]).toContain("- [ ] First\n- [ ] Second\n");

    await key($("textarea"), "Enter");
    const next = $<HTMLTextAreaElement>('textarea[aria-label="New card"]');
    expect(next.value).toBe("");
    await key(next, "Escape");
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).toContain("Second");
  });

  it("writes no empty card and leaves an emptied one as it was", async () => {
    await openFile();
    await click(addButton());
    await type($("textarea"), "x");
    await type($("textarea"), "");
    await key($("textarea"), "Escape");

    await click($(".group\\/card"));
    await type($("textarea"), "Fir");
    await type($("textarea"), "");
    await key($("textarea"), "Escape");
    await save();
    expect(disk.body).toContain("- [ ] First\n\n## Done");
    expect(host.textContent).toContain("First");
  });

  it("undoes and redoes", async () => {
    await openFile();
    await click($('[aria-label="Delete card"]'));
    expect(host.textContent).not.toContain("First");
    await key(window, "z", { ctrlKey: true, code: "KeyZ" });
    expect(host.textContent).toContain("First");
    await key(window, "Z", { ctrlKey: true, shiftKey: true, code: "KeyZ" });
    expect(host.textContent).not.toContain("First");
  });

  it("shows its Markdown, with board changes in it, and comes back", async () => {
    await openFile();
    await click($('[aria-label="Mark as done"]'));
    await act(async () => { window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail: { path, handled: false } })); });
    await settle();
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toContain("- [x] First");

    await act(async () => { window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail: { path, handled: false } })); });
    await settle();
    expect($('[aria-label="Mark as not done"]')).not.toBeNull();
  });

  it("follows a change made on disk, ending what was being written", async () => {
    await openFile();
    await click(addButton());
    disk = { ...disk, body: "\n## Elsewhere\n\n- [ ] Theirs\n" };
    await act(async () => { await useStore.getState().reloadNote(path); });
    await settle();
    expect(host.textContent).toContain("Theirs");
    expect(host.querySelector("textarea")).toBeNull();
    expect(writes).toEqual([]);
  });

  it("keeps a card being written through a conflict", async () => {
    await openFile();
    await click(addButton());
    await type($("textarea"), "Mine");
    await act(async () => { useStore.getState().handleExternalChange({ path, kind: "modified" }); });
    const keep = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Keep mine"))!;
    await click(keep);
    expect(writes[writes.length - 1]).toContain("- [ ] First\n- [ ] Mine\n");
  });

  it("says why a file that doesn't fit is shown as a note", async () => {
    disk = { body: `${NEW_BOARD_BODY}\nNotes to self\n`, properties: boardProperty };
    await openFile();
    expect(host.querySelector("section")).toBeNull();
    expect($('[role="status"]').textContent).toContain("Shown as a note: there is text between cards and columns");
    expect(host.textContent).toContain("Notes to self");
  });

  it("leaves a note without the property as a note", async () => {
    disk = { body: NEW_BOARD_BODY, properties: { status: "none", yaml: "", entries: [] } };
    await openFile();
    expect(host.querySelector("section")).toBeNull();
    expect(host.querySelector('[role="status"]')).toBeNull();
  });
});
