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
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => `glade-img://localhost/${encodeURIComponent(path)}` }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast, Toaster: () => null }));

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
  toast.mockClear();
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
const card = () => $('[data-drag-id^="k:"]');
/** Open the first card's menu and choose from it. */
async function choose(label: string) {
  await click(card());
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent?.startsWith(label))!;
  await click(item);
  // The menu hands over once it has closed.
  await settle();
}

describe("a board in a pane", () => {
  it("shows no done state, and ticks a checklist item by one character", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [x] First\n    - [ ] step\n\n## Done\n\n**Complete**\n" };
    await openFile();
    expect([...host.querySelectorAll("section")].map((s) => s.getAttribute("aria-label"))).toEqual(["Todo", "Done"]);
    // Ticked in the file, which only the column says here.
    expect(card().querySelectorAll("input, button")).toHaveLength(1);
    expect(document.body.textContent).not.toContain("done");

    await click(card().querySelector("input")!);
    expect(card().querySelector("input")!.checked).toBe(true);
    // Not a click on the card.
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await save();
    expect(writes).toEqual(["\n## Todo\n\n- [x] First\n    - [x] step\n\n## Done\n\n**Complete**\n"]);
  });

  it("adds a checklist from the menu, and leaves no empty item behind", async () => {
    await openFile();
    await choose("Add checklist");
    const field = $<HTMLTextAreaElement>('textarea[aria-label="Card"]');
    expect(field.value).toBe("First\n- [ ] ");
    await type(field, "First\n- [ ] one");
    field.setSelectionRange(field.value.length, field.value.length);
    await key(field, "Enter", { shiftKey: true });
    expect(field.value).toBe("First\n- [ ] one\n- [ ] ");
    await key(field, "Escape");
    await save();
    expect(disk.body).toContain("- [ ] First\n    - [ ] one\n\n## Done");
  });

  it("links a note picked while typing [[", async () => {
    await openFile();
    useStore.setState({ target: { kind: "folder", path: "/notes" }, entries: [{ id: "/notes/ideas/Big plan.md", name: "Big plan", path: "/notes/ideas/Big plan.md", is_dir: false, children: [], modified: null, created_at: null, tags: [] }] });
    await choose("Edit");
    const field = $<HTMLTextAreaElement>("textarea");
    await type(field, "See [[big");
    await settle();
    expect(document.querySelector('[role="listbox"]')!.textContent).toContain("Big plan");
    await key(field, "Enter");
    expect(field.value).toBe("See [[./ideas/Big plan.md|Big plan]] ");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("saves a pasted image next to the note and shows it", async () => {
    await openFile();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: any) => command === "save_pasted_image" ? "my%20shot%20(1).png" : base(command, args));
    await choose("Edit");
    const field = $<HTMLTextAreaElement>("textarea");
    field.setSelectionRange(field.value.length, field.value.length);
    const image = new File(["x"], "shot.png", { type: "image/png" });
    image.arrayBuffer ??= async () => new ArrayBuffer(1);
    const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files: [image], types: ["Files"] } });
    await act(async () => { field.dispatchEvent(paste); });
    await settle();
    expect(field.value).toBe("First![](my%20shot%20%281%29.png)");
    await key(field, "Escape");
    expect(card().querySelector("img")!.getAttribute("src")).toContain("shot");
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

    await choose("Edit");
    await type($("textarea"), "Fir");
    await type($("textarea"), "");
    await key($("textarea"), "Escape");
    await save();
    expect(disk.body).toContain("- [ ] First\n\n## Done");
    expect(host.textContent).toContain("First");
  });

  it("undoes and redoes", async () => {
    await openFile();
    await choose("Delete");
    expect(host.textContent).not.toContain("First");
    await key(window, "z", { ctrlKey: true, code: "KeyZ" });
    expect(host.textContent).toContain("First");
    await key(window, "Z", { ctrlKey: true, shiftKey: true, code: "KeyZ" });
    expect(host.textContent).not.toContain("First");
  });

  it("opens a card's menu from the keyboard and moves the card to another column", async () => {
    await openFile();
    await key(card(), "F10", { shiftKey: true });
    const item = (label: string) => [...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent?.startsWith(label))!;
    await click(item("Move to"));
    await settle();
    await click(item("Done"));
    await settle();
    await save();
    expect(writes).toEqual(["\n## Todo\n\n## Done\n\n**Complete**\n- [x] First\n"]);
  });

  it("puts a deleted card back from the notice, unless the board changed since", async () => {
    await openFile();
    const undoFromNotice = () => act(async () => { toast.mock.calls[toast.mock.calls.length - 1][1].action.onClick(); });

    await choose("Delete");
    expect(toast).toHaveBeenLastCalledWith("Card deleted", expect.anything());
    await undoFromNotice();
    expect(card().textContent).toContain("First");

    await choose("Delete");
    await click(addButton());
    await type($('textarea[aria-label="New card"]'), "Second");
    await key($("textarea"), "Escape");
    await undoFromNotice();
    expect(host.textContent).not.toContain("First");
    expect(host.textContent).toContain("Second");
  });

  it("shows its Markdown, with board changes in it, and comes back", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [ ] First\n    - [ ] step\n" };
    await openFile();
    await click(card().querySelector("input")!);
    await act(async () => { window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail: { path, handled: false } })); });
    await settle();
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toContain("- [x] step");

    await act(async () => { window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail: { path, handled: false } })); });
    await settle();
    expect(card().querySelector("input")!.checked).toBe(true);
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
