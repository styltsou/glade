import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/react";
import { useStore } from "@/store";
import { NEW_BOARD_BODY } from "@/lib/board";
import { PaneArea } from "./PaneArea";
import { TooltipProvider } from "@/components/ui/tooltip";

// The editors measure text, which there is no layout for here.
Range.prototype.getClientRects ??= () => [new DOMRect()] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => `glade-img://localhost/${encodeURIComponent(path)}` }));
const writeText = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast, Toaster: () => null }));

// The editor's saving and loading, the board view and the store are real.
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
  toast.success.mockClear();
  writeText.mockReset().mockResolvedValue(undefined);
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
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const titleField = () => dialog().querySelector<HTMLTextAreaElement>('textarea[aria-label="Title"]')!;
const description = () => dialog().querySelector<HTMLElement>('[role="textbox"][aria-label="Description"]')!;
const editor = () => (description() as any).editor as Editor;
/** Type in the description, where the caret is. */
const write = async (text: string) => { await act(async () => { editor().commands.insertContent({ type: "text", text }); }); };
const newItem = () => dialog().querySelector<HTMLTextAreaElement>('textarea[aria-label="New item"]')!;
const button = (label: string) => [...dialog().querySelectorAll("button")].find((entry) => entry.textContent?.startsWith(label))!;
const shownTitle = () => dialog().querySelector<HTMLElement>('[aria-label="Edit title"]')!;
const openTitle = () => click(shownTitle());
const bigPlan = { id: "/notes/ideas/Big plan.md", name: "Big plan", path: "/notes/ideas/Big plan.md", is_dir: false, children: [], modified: null, created_at: null, tags: [] };
const list = () => document.querySelector('[role="listbox"]');
/** The list of notes, once the search for it is done. */
const listed = async () => {
  for (let tries = 0; tries < 50 && !list(); tries++) await settle();
};
const blur = async (element: HTMLElement) => { await act(async () => { element.blur(); }); };
/** Open the first card's menu and choose from it. */
async function choose(label: string) {
  await act(async () => { card().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent?.startsWith(label))!;
  await click(item);
  // The menu hands over once it has closed.
  await settle();
}

describe("a board in a pane", () => {
  it("shows no done state, and ticks a checklist item in the card by one character", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [x] First\n    - [ ] step\n\n## Done\n\n**Complete**\n" };
    await openFile();
    expect([...host.querySelectorAll("section")].map((s) => s.getAttribute("aria-label"))).toEqual(["Todo", "Done"]);
    // The front sums the checklist up.
    expect(card().querySelectorAll("input, button")).toHaveLength(0);
    expect(card().textContent).toBe("First\n0/1");

    await click(card());
    await click(dialog().querySelector('[role="checkbox"]')!);
    expect(dialog().querySelector('[role="checkbox"]')!.getAttribute("aria-checked")).toBe("true");
    expect(card().textContent).toBe("First\n1/1");
    await save();
    expect(writes).toEqual(["\n## Todo\n\n- [x] First\n    - [x] step\n\n## Done\n\n**Complete**\n"]);
  });

  it("opens a card to write its title and description", async () => {
    await openFile();
    await click(card());
    await openTitle();
    await type(titleField(), "Renamed");
    await blur(titleField());
    await click(dialog().querySelector('[aria-label="Add a description"]')!);
    const field = description();
    expect(document.activeElement).toBe(field);
    await write("Some detail");
    // Enter goes on in a new paragraph, so the field stays. Left empty, it isn't written.
    await key(field, "Enter");
    expect(editor().state.doc.childCount).toBe(2);
    expect(description()).toBe(field);
    await key(field, "Escape");
    expect(dialog()).not.toBeNull();
    expect(dialog().textContent).toContain("Some detail");
    expect(card().querySelector('[aria-label="Has a description"]')).not.toBeNull();
    await save();
    expect(disk.body).toContain("- [ ] Renamed\n    Some detail\n\n## Done");
  });

  it("shows a description as it is while it is written, and keeps what isn't touched", async () => {
    const text = ["# Heading", "One", "two **three**", "", "* old bullet", "", "Last"].map((line) => line && `    ${line}`).join("\n");
    disk = { ...disk, body: `\n## Todo\n\n- [ ] First\n${text}\n\n## Done\n\n**Complete**\n` };
    await openFile();
    await click(card());
    await click(dialog().querySelector('[aria-label="Edit description"]')!);
    expect(description().querySelector("h1")!.textContent).toBe("Heading");
    expect(description().querySelector("strong")!.textContent).toBe("three");
    await write(" words");
    // A menu or dialog of the editor's own lies beside the app, and is not a way out.
    const menu = document.createElement("div");
    document.body.append(menu);
    menu.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    menu.remove();
    expect(description()).not.toBeNull();
    await act(async () => { dialog().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(description()).toBeNull();
    await save();
    expect(disk.body).toBe(`\n## Todo\n\n- [ ] First\n${text} words\n\n## Done\n\n**Complete**\n`);
  });

  it("keeps the title of a card whose title field is emptied", async () => {
    await openFile();
    await click(card());
    await openTitle();
    await type(titleField(), "");
    await blur(titleField());
    expect(shownTitle().textContent!.trim()).toBe("First");
    expect(writes).toEqual([]);
  });

  it("adds checklist items one after another, apart from the description", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [ ] First\n    Why it matters\n\n## Done\n\n**Complete**\n" };
    await openFile();
    await click(card());
    await click(button("Add checklist"));
    const field = newItem();
    await type(field, "one");
    await key(field, "Enter");
    expect(newItem()).toBe(field);
    expect(field.value).toBe("");
    await type(field, "two");
    await key(field, "Enter");
    await key(field, "Escape");
    expect(newItem()).toBeNull();
    expect(dialog()).not.toBeNull();
    expect(dialog().textContent).toContain("0/2");
    await save();
    expect(disk.body).toContain("- [ ] First\n    Why it matters\n    - [ ] one\n    - [ ] two\n\n## Done");

    // The description is written without them, and they stay where they are.
    await click(dialog().querySelector('[aria-label="Edit description"]')!);
    expect(description().textContent).toBe("Why it matters");
    await act(async () => { editor().commands.selectAll(); });
    await write("Why");
    await key(description(), "Escape");
    await save();
    expect(disk.body).toContain("- [ ] First\n    Why\n    - [ ] one\n    - [ ] two\n\n## Done");
  });

  it("renames and removes checklist items", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [ ] First\n    - [ ] one\n    - [x] two\n\n## Done\n\n**Complete**\n" };
    await openFile();
    await click(card());
    await click(dialog().querySelector('[aria-label="Edit one"]')!);
    const field = dialog().querySelector<HTMLTextAreaElement>('textarea[aria-label="Checklist item"]')!;
    await type(field, "uno");
    await key(field, "Enter");
    await click(dialog().querySelector('[aria-label="Remove two"]')!);
    await save();
    expect(disk.body).toContain("- [ ] First\n    - [ ] uno\n\n## Done");
  });

  it("copies the whole card as formatted Markdown", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [ ] First\n    Why it matters\n    - [ ] one\n    - [x] two\n\n## Done\n\n**Complete**\n" };
    await openFile();
    await click(card());
    const copy = dialog().querySelector<HTMLButtonElement>('button[aria-label="Copy card"]')!;
    await click(copy);
    expect(writeText).toHaveBeenCalledWith("# First\n\nWhy it matters\n\n- [ ] one\n- [x] two");
    await act(async () => { await Promise.resolve(); });
    expect(copy.className).toContain("bg-primary/10");
  });

  it("copies the whole card as Markdown from its menu", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [ ] First\n    Why it matters\n    - [ ] one\n    - [x] two\n\n## Done\n\n**Complete**\n" };
    await openFile();
    await choose("Copy");
    await act(async () => { await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith("# First\n\nWhy it matters\n\n- [ ] one\n- [x] two");
    expect(toast.success).toHaveBeenCalledWith("Card copied");
  });

  it("stays until it has faded out, and turns around when opened again", async () => {
    const flights: { onfinish: (() => void) | null; target: Element; waits: boolean }[] = [];
    (Element.prototype as any).animate = function (this: Element) {
      const flight = { onfinish: null, cancel: () => {}, target: this, waits: false, pause() { this.waits = true; }, play() { this.waits = false; } };
      flights.push(flight);
      return flight;
    };
    const land = () => act(async () => { flights.filter((f) => f.target === dialog()).pop()!.onfinish!(); });
    try {
      await openFile();
      await click(card());
      // It starts once its first frame has been drawn.
      expect(flights.length > 0 && flights.every((flight) => flight.waits)).toBe(true);
      await act(async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); });
      expect(flights.some((flight) => flight.waits)).toBe(false);
      await land();
      const opened = dialog();

      await key(opened, "Escape");
      expect(dialog()).toBe(opened);
      expect(document.activeElement).toBe(card());
      await click(card());
      expect(dialog()).toBe(opened);

      await click(document.querySelector("[data-card-scrim]")!);
      await land();
      expect(dialog()).toBeNull();
    } finally {
      delete (Element.prototype as any).animate;
    }
  });

  it("links a note picked while typing [[", async () => {
    await openFile();
    useStore.setState({ target: { kind: "folder", path: "/notes" }, entries: [bigPlan] });
    await click(card());
    await click(dialog().querySelector('[aria-label="Add a description"]')!);
    const field = description();
    await write("See [[big");
    await listed();
    expect(list()!.textContent).toContain("Big plan");
    await key(field, "Enter");
    expect(field.querySelector("a")!.textContent).toBe("Big plan");
    expect(list()).toBeNull();

    // Escape closes the list, and only the next one finishes the description.
    await write("[[big");
    await listed();
    await key(field, "Escape");
    expect(list()).toBeNull();
    expect(description()).toBe(field);
    await key(field, "Escape");
    expect(description()).toBeNull();
    expect(dialog()).not.toBeNull();
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Edit description");
    await save();
    expect(disk.body).toContain("    See [[./ideas/Big plan.md|Big plan]] ");
  });

  it("links a note picked while typing @, in a title, a description and an item", async () => {
    await openFile();
    useStore.setState({ target: { kind: "folder", path: "/notes" }, entries: [bigPlan] });
    const link = "[Big plan](ideas/Big%20plan.md)";
    const mention = async (field: HTMLTextAreaElement) => {
      await type(field, "See @big");
      await settle();
      expect(list()!.textContent).toContain("Big plan");
      await key(field, "Enter");
      expect(field.value).toBe(`See ${link} `);
      expect(list()).toBeNull();
    };
    await click(card());
    await openTitle();
    await mention(titleField());
    await key(titleField(), "Enter");
    // Shown as a link, not as its source.
    expect(titleField()).toBeNull();
    expect(shownTitle().textContent!.trim()).toBe("See Big plan");
    expect(shownTitle().querySelector("a")!.getAttribute("href")).toBe("ideas/Big%20plan.md");
    expect(document.activeElement).toBe(shownTitle());

    await click(dialog().querySelector('[aria-label="Add a description"]')!);
    await write("See @big");
    await listed();
    expect(list()!.textContent).toContain("Big plan");
    await key(description(), "Enter");
    expect(list()).toBeNull();
    await key(description(), "Enter", { ctrlKey: true });
    expect(description()).toBeNull();
    await click(button("Add checklist"));
    await mention(newItem());
    await key(newItem(), "Escape");
    await save();
    expect(disk.body).toContain(`- [ ] See ${link}\n    See ${link}\n    - [ ] See ${link}\n`);
  });

  it("leaves an @ that names no note as text", async () => {
    await openFile();
    useStore.setState({ target: { kind: "folder", path: "/notes" }, entries: [bigPlan] });
    await click(card());
    await openTitle();
    await type(titleField(), "Ask @maria");
    await settle();
    expect(list()).toBeNull();
    await key(titleField(), "Enter");
    expect(shownTitle().textContent!.trim()).toBe("Ask @maria");
  });

  it("writes a picture typed in a title once", async () => {
    await openFile();
    await click(card());
    await openTitle();
    await type(titleField(), "First ![](a.png)");
    await type(titleField(), "First ![](a.png) more");
    await key(titleField(), "Enter");
    await save();
    expect(disk.body).toContain("- [ ] First ![](a.png) more\n\n## Done");
  });

  it("saves an image the webview pasted by itself, and never its passing address", async () => {
    await openFile();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: any) => command === "save_pasted_image" ? "shot.png" : base(command, args));
    const blob = Object.assign(new Blob(["x"], { type: "image/png" }), { arrayBuffer: async () => new ArrayBuffer(1) });
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue({ blob: async () => blob } as any);
    await click(card());
    await click(dialog().querySelector('[aria-label="Add a description"]')!);
    await act(async () => { editor().view.pasteHTML('<img src="blob:http://localhost/1">', new Event("paste") as ClipboardEvent); });
    await settle();
    fetched.mockRestore();
    await save();
    expect(disk.body).toContain("![](shot.png)");
    expect(writes.join()).not.toContain("blob:");
  });

  it("saves a pasted image next to the note and shows it as the cover", async () => {
    await openFile();
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: any) => command === "save_pasted_image" ? "my%20shot%20(1).png" : base(command, args));
    await click(card());
    await click(dialog().querySelector('[aria-label="Add a description"]')!);
    const field = description();
    const image = new File(["x"], "shot.png", { type: "image/png" });
    image.arrayBuffer ??= async () => new ArrayBuffer(1);
    const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files: [image], items: [], types: ["Files"], getData: () => "" } });
    await act(async () => { field.dispatchEvent(paste); });
    await settle();
    expect(field.querySelector("img")).not.toBeNull();
    await key(field, "Escape");
    await save();
    expect(disk.body).toContain("- [ ] First\n    ![](my%20shot%20\\(1\\).png)\n");
    expect(card().querySelector("img")!.getAttribute("src")).toContain("shot");
  });

  it("adds pictures dropped on a card above its checklist, as one change", async () => {
    disk.body = "\n## Todo\n\n- [ ] First\n    Why\n    - [ ] step\n- [ ] Second\n\n## Done\n";
    await openFile();
    act(() => useStore.setState({ target: { kind: "folder", path: "/notes" } as any }));
    const drop = async (files: string[]) => {
      await act(async () => { card().dispatchEvent(new CustomEvent("glade:drop-images", { detail: files, bubbles: true })); });
      await settle();
    };
    await drop(["/notes/img/my shot.png", "/notes/b.png"]);
    await save();
    expect(disk.body).toContain("- [ ] First\n    Why\n\n    ![my shot](img/my%20shot.png) ![b](b.png)\n    - [ ] step\n- [ ] Second");
    expect(dialog()).toBeNull();
    // The new cover shows it. Beside one that was there, it has to be said.
    expect(toast.success).not.toHaveBeenCalled();
    await drop(["/notes/c.png"]);
    expect(toast.success).toHaveBeenCalledWith("Image added to the card");
    await key(window, "z", { ctrlKey: true });
    await key(window, "z", { ctrlKey: true });
    await save();
    expect(disk.body).toContain("- [ ] First\n    Why\n    - [ ] step\n");
  });

  describe("the buttons on a picture in an open card", () => {
    const pictures = () => [...dialog().querySelectorAll<HTMLImageElement>('[aria-label$="escription"] img:not(.ProseMirror-separator)')];
    const hover = (picture: Element) => act(async () => { picture.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); });
    const tool = (label: string) => dialog().querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
    beforeEach(async () => {
      disk.body = "\n## Todo\n\n- [ ] First\n    ![](a.png)\n\n    Why\n\n    ![](b.png)\n- [ ] Second\n\n## Done\n";
      await openFile();
      await click(card());
    });
    const front = () => card().querySelector("img")?.getAttribute("src");

    it("choose the cover, take it away and remove a picture while the card is read", async () => {
      expect(tool("Remove image")).toBeNull();
      await hover(pictures()[0]);
      expect(tool("Remove cover").getAttribute("aria-pressed")).toBe("true");
      await hover(pictures()[1]);
      await click(tool("Use as cover"));
      // The button doesn't open the description.
      expect(dialog().querySelector(".ProseMirror")).toBeNull();
      expect(front()).toContain("b.png");
      await save();
      expect(disk.body).toContain('    ![](a.png)\n\n    Why\n\n    ![](b.png "cover")\n');
      expect(pictures().every((picture) => !picture.title)).toBe(true);
      await hover(pictures()[1]);
      await click(tool("Remove cover"));
      expect(front()).toBeUndefined();
      await hover(pictures()[0]);
      await click(tool("Use as cover"));
      await hover(pictures()[0]);
      await click(tool("Remove image"));
      expect(pictures()).toHaveLength(1);
      await save();
      expect(disk.body).toContain("- [ ] First\n\n    Why\n\n    ![](b.png)\n- [ ] Second");
      const { action } = toast.mock.lastCall![1];
      await act(async () => { action.onClick(); });
      await save();
      expect(disk.body).toContain("- [ ] First\n    ![](a.png)\n");
      expect(pictures()).toHaveLength(2);
    });

    it("are also on one that is missing, which shows its name, read or written, until it is back", async () => {
      const shown = () => pictures().map((picture) => picture.closest<HTMLElement>(".missing-picture")?.dataset.name ?? null);
      const settled = (type: string) => act(async () => { pictures()[1].dispatchEvent(new Event(type)); await new Promise((done) => requestAnimationFrame(done)); });
      expect(shown()).toEqual([null, null]);
      await settled("error");
      expect(shown()).toEqual([null, "b.png"]);
      await hover(pictures()[1]);
      expect(tool("Use as cover")).not.toBeNull();
      // There is nothing to look at, so a click on it writes, as on text.
      await click(pictures()[1]);
      await settle();
      expect(dialog().querySelector(".ProseMirror")).not.toBeNull();
      expect(shown()).toEqual([null, "b.png"]);
      await settled("load");
      expect(shown()).toEqual([null, null]);
      await save();
      expect(disk.body).toContain("    ![](a.png)\n\n    Why\n\n    ![](b.png)\n");
    });

    it("leave a title that is being written as it is", async () => {
      await click(dialog().querySelector('[aria-label="Edit title"]')!);
      await hover(pictures()[0]);
      await click(tool("Remove image"));
      await type(dialog().querySelector("textarea")!, "First one");
      await save();
      expect(disk.body).toContain("- [ ] First one\n");
      expect(disk.body).not.toContain("a.png");
    });

    it("do the same while it is written, which goes on", async () => {
      await click(dialog().querySelector('[aria-label="Edit description"]')!);
      await settle();
      await hover(pictures()[1]);
      await click(tool("Use as cover"));
      await save();
      expect(disk.body).toContain('![](b.png "cover")');
      expect(front()).toContain("b.png");
      expect(pictures()[1].getAttribute("data-title")).toBeNull();
      await hover(pictures()[0]);
      await click(tool("Remove image"));
      expect(description()).not.toBeNull();
      await save();
      expect(disk.body).not.toContain("a.png");
      await act(async () => { editor().commands.undo(); });
      await save();
      expect(disk.body).toContain("a.png");
    });
  });

  describe("pasting a picture into a new card", () => {
    const field = () => $<HTMLTextAreaElement>('textarea[aria-label="New card"]');
    const paste = async (types: string[], files: File[] = [], html = "") => {
      const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files, types, getData: (type: string) => type === "text/html" ? html : "" } });
      await act(async () => { field().dispatchEvent(event); });
      return event;
    };
    const picture = () => Object.assign(new Blob(["x"], { type: "image/png" }), { arrayBuffer: async () => new ArrayBuffer(1) });
    beforeEach(async () => {
      const base = invoke.getMockImplementation()!;
      invoke.mockImplementation(async (command: string, args: any) => command === "save_pasted_image" ? "shot.png" : base(command, args));
      await openFile();
      await click(addButton());
    });

    it("shows it above the text, and writes it under the title", async () => {
      await paste(["Files"], [picture() as File]);
      await settle();
      expect(field().value).toBe("");
      expect(field().closest("[data-cards]")!.querySelector('img[src*="shot"]')).not.toBeNull();
      await type(field(), "Mockup");
      await key(field(), "Enter");
      await save();
      expect(disk.body).toContain("- [ ] First\n- [ ] Mockup\n    ![](shot.png)\n");
      // Ready for another, without it.
      expect(field().closest("[data-cards]")!.querySelectorAll('img[src*="shot"]').length).toBe(1);
    });

    it("takes it from where WebKitGTK puts it, which says nothing of it", async () => {
      const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue({ blob: async () => picture() } as any);
      await paste([]);
      const catcher = field().parentElement!.lastElementChild!;
      expect(catcher).not.toBe(field());
      catcher.innerHTML = '<img src="blob:http://localhost/1">';
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
      await settle();
      expect(fetched).toHaveBeenCalledWith("blob:http://localhost/1");
      fetched.mockRestore();
      expect(catcher.isConnected).toBe(false);
      expect(document.activeElement).toBe(field());
      await key(field(), "Enter");
      await save();
      expect(disk.body).toContain("- [ ] First\n- [ ] ![](shot.png)\n");
    });

    it("links one copied from a web page, and leaves text to the field", async () => {
      expect((await paste(["text/html"], [], '<p>Hi <img src="https://example.com/a.png"></p>')).defaultPrevented).toBe(false);
      expect((await paste(["text/plain"])).defaultPrevented).toBe(false);
      await paste(["text/html"], [], '<meta charset="utf-8"><img src="https://example.com/a.png" alt="A">');
      await settle();
      await save();
      expect(disk.body).toContain("- [ ] ![A](https://example.com/a.png)\n");
      // Taken off again with Backspace in the empty field, no card is left.
      await key(field(), "Backspace");
      await key(field(), "Escape");
      await save();
      expect(disk.body).not.toContain("example.com");
    });
  });

  it("gives a cover its picture's shape, and hides one whose file is missing until it is back", async () => {
    disk.body = "\n## Todo\n\n- [ ] First\n    ![](tall.png)\n- [ ] ![](my%20gone.png)\n\n## Done\n";
    await openFile();
    const [tall, gone] = [...host.querySelectorAll<HTMLImageElement>("[data-drag-id] img")];
    Object.defineProperties(tall, { naturalWidth: { value: 300 }, naturalHeight: { value: 900 } });
    await act(async () => { tall.dispatchEvent(new Event("load")); });
    expect([tall.getAttribute("width"), tall.getAttribute("height")]).toEqual(["300", "900"]);
    const box = gone.closest("[data-drag-id]")!;
    expect(box.textContent).toBe("");
    await act(async () => { gone.dispatchEvent(new Event("error")); });
    expect(gone.parentElement!.classList.contains("hidden")).toBe(true);
    expect(box.textContent).toBe("my gone.png");
    await act(async () => { gone.dispatchEvent(new Event("load")); });
    expect(gone.parentElement!.classList.contains("hidden")).toBe(false);
    expect(box.textContent).toBe("");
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

  it("writes no empty card", async () => {
    await openFile();
    await click(addButton());
    await type($("textarea"), "x");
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

  /** The board, scrollable as far as there is no layout to say. */
  const scroller = () => {
    const element = $("[data-board]");
    Object.defineProperty(element, "scrollLeft", { configurable: true, writable: true, value: 0 });
    return element;
  };
  it("keeps the description's height until a press beside it is let go", async () => {
    await openFile();
    await click(card());
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.contains(description()) ? 70 : 30; });
    try {
      const text = () => dialog().querySelector<HTMLElement>('section[aria-label="Description"] [role="group"]')!;
      await click(text());
      await act(async () => { button("Add checklist").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
      await act(async () => { button("Add checklist").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
      expect(text().style.minHeight).toBe("70px");
      await act(async () => { button("Add checklist").dispatchEvent(new MouseEvent("pointerup", { bubbles: true })); });
      await settle();
      expect(text().style.minHeight).toBe("");
    } finally {
      height.mockRestore();
    }
  });

  const point = async (element: Element, event: string, clientX = 0) => {
    await act(async () => { element.dispatchEvent(new MouseEvent(event, { bubbles: true, cancelable: true, clientX })); });
  };
  const space = (element: Element) => key(element, " ", { code: "Space" });
  const release = (element: Element) => act(async () => { element.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true })); });

  it("shows a board on its way as one, when the folder scan knows it is", async () => {
    const read = invoke.getMockImplementation()!;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    invoke.mockImplementation(async (command: string, args: any) => {
      if (command === "read_note") await held;
      return read(command, args);
    });
    await act(async () => {
      void useStore.getState().applyTarget({ kind: "file", path });
      useStore.setState({ entries: [{ id: path, name: "board", path, is_dir: false, children: [], modified: null, created_at: null, tags: [], board: true }] });
      root.render(<TooltipProvider><PaneArea /></TooltipProvider>);
    });
    await settle();
    expect(document.querySelector('[aria-label="Loading board"]')).not.toBeNull();
    expect(document.querySelector('[aria-label="Table of contents"]')).toBeNull();
    await act(async () => { release(); await held; });
    await vi.waitFor(async () => { await settle(); expect(document.querySelector("[data-board]")).not.toBeNull(); });
    expect(document.querySelector('[aria-label="Loading board"]')).toBeNull();
  });

  it("scrolls to the end to name a new column, and again once Enter has added it", async () => {
    await openFile();
    const board = document.querySelector<HTMLElement>("[data-board]")!;
    const scrollTo = vi.fn();
    board.scrollTo = scrollTo;
    await click([...board.querySelectorAll("button")].find((element) => element.textContent === "Add column")!);
    const field = document.querySelector<HTMLInputElement>('[aria-label="New column name"]')!;
    expect(document.activeElement).toBe(field);
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe("New column");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Later");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await key(field, "Enter");
    expect(board.querySelectorAll("section")).toHaveLength(3);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it("moves a column from its menu, as one change", async () => {
    disk.body = "\n## Todo\n\n- [ ] First\n\n## Doing\n\n## Done\n\n**Complete**\n";
    await openFile();
    const names = () => [...host.querySelectorAll("section")].map((column) => column.getAttribute("aria-label"));
    const options = (name: string) => $(`[aria-label="Options for ${name}"]`);
    const items = () => [...document.querySelectorAll('[role="menuitem"]')];
    const open = async (name: string) => { options(name).focus(); await key(options(name), "Enter"); };
    const move = async (name: string, label: string) => {
      await open(name);
      await click(items().find((item) => item.textContent === label)!);
      await settle();
    };

    await open("Todo");
    expect(items().filter((item) => item.hasAttribute("data-disabled")).map((item) => item.textContent)).toEqual(["Move left", "Move to start"]);
    await key(document.activeElement!, "Escape");
    await settle();

    await move("Todo", "Move to end");
    expect(names()).toEqual(["Doing", "Done", "Todo"]);
    // The keyboard stays with the column.
    expect(document.activeElement).toBe(options("Todo"));
    await move("Todo", "Move left");
    expect(names()).toEqual(["Doing", "Todo", "Done"]);
    await move("Doing", "Move right");
    expect(names()).toEqual(["Todo", "Doing", "Done"]);
    await move("Done", "Move to start");
    expect(names()).toEqual(["Done", "Todo", "Doing"]);

    await key(window, "z", { ctrlKey: true, code: "KeyZ" });
    expect(names()).toEqual(["Todo", "Doing", "Done"]);
  });

  it("selects cards with Ctrl+click, until one is opened, Escape or a click elsewhere", async () => {
    disk.body = "\n## Todo\n\n- [ ] First\n- [ ] Second\n\n## Done\n\n**Complete**\n";
    await openFile();
    const cards = () => [...document.querySelectorAll<HTMLElement>('[data-drag-id^="k:"]')];
    const pick = (element: HTMLElement) => act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); });
    const selected = () => cards().filter((element) => element.getAttribute("aria-pressed") === "true").map((element) => element.textContent!.trim());

    await pick(cards()[0]);
    await pick(cards()[1]);
    expect(selected()).toEqual(["First", "Second"]);
    expect(dialog()).toBeNull();
    await pick(cards()[0]);
    expect(selected()).toEqual(["Second"]);

    await key(cards()[0], "Escape");
    expect(selected()).toEqual([]);
    await pick(cards()[0]);
    await click(document.querySelector("[data-board]")!);
    expect(selected()).toEqual([]);

    await pick(cards()[0]);
    await click(cards()[1]);
    expect(dialog()).not.toBeNull();
    expect(selected()).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("scrolls sideways when its empty space is dragged, but not when a card is", async () => {
    await openFile();
    const board = scroller();
    await point(board, "pointerdown", 200);
    await point(board, "pointermove", 140);
    expect(board.scrollLeft).toBe(60);
    await point(board, "pointerup", 140);
    await point(board, "pointermove", 100);
    expect(board.scrollLeft).toBe(60);

    await point(card(), "pointerdown", 200);
    await point(card(), "pointermove", 140);
    expect(board.scrollLeft).toBe(60);
    await point(card(), "pointerup", 140);
  });

  it("scrolls from a card while Space is held, without opening it", async () => {
    await openFile();
    const board = scroller();
    await point(card(), "pointermove");
    await space(card());
    expect(board.getAttribute("data-pan")).toBe("ready");
    await point(card(), "pointerdown", 200);
    await point(card(), "pointermove", 150);
    await point(card(), "pointerup", 150);
    await click(card());
    expect(board.scrollLeft).toBe(50);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await release(card());
    expect(board.hasAttribute("data-pan")).toBe(false);
  });

  it("marks the board while Ctrl is held over it, but not while writing", async () => {
    await openFile();
    const board = scroller();
    const control = (target: EventTarget, type = "keydown") => act(async () => { target.dispatchEvent(new KeyboardEvent(type, { key: "Control", bubbles: true, cancelable: true })); });
    await control(window);
    expect(board.hasAttribute("data-mod")).toBe(false);
    await point(board, "pointermove");
    await control(window);
    expect(board.hasAttribute("data-mod")).toBe(true);
    await control(window, "keyup");
    expect(board.hasAttribute("data-mod")).toBe(false);

    // Let go in another window, it isn't left behind.
    await control(window);
    await act(async () => { window.dispatchEvent(new Event("blur")); });
    expect(board.hasAttribute("data-mod")).toBe(false);

    await click(addButton());
    await control($("textarea"));
    expect(board.hasAttribute("data-mod")).toBe(false);
  });

  it("leaves Space to a card reached with the keyboard, and to a field being written", async () => {
    await openFile();
    const board = scroller();
    await click(addButton());
    await point(board, "pointermove");
    await space($("textarea"));
    expect(board.hasAttribute("data-pan")).toBe(false);
    await key($("textarea"), "Escape");

    await key(window, "Tab");
    await space(card());
    expect(board.hasAttribute("data-pan")).toBe(false);
  });

  it("shows its Markdown, with board changes in it, and comes back", async () => {
    disk = { ...disk, body: "\n## Todo\n\n- [ ] First\n    - [ ] step\n" };
    await openFile();
    await click(card());
    await click(dialog().querySelector('[role="checkbox"]')!);
    await key(dialog(), "Escape");
    expect(dialog()).toBeNull();
    await act(async () => { window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail: { path, handled: false } })); });
    await settle();
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toContain("- [x] step");

    await act(async () => { window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail: { path, handled: false } })); });
    await settle();
    expect(card().textContent).toContain("1/1");
  });

  it("moves an open card to another column, and closes when the file changes on disk", async () => {
    await openFile();
    await click(card());
    await act(async () => { button("Todo").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await click([...document.querySelectorAll('[role="menuitem"]')].find((entry) => entry.textContent === "Done")!);
    await settle();
    expect(button("Done")).toBeDefined();
    await save();
    expect(writes).toEqual(["\n## Todo\n\n## Done\n\n**Complete**\n- [x] First\n"]);

    disk = { ...disk, body: "\n## Elsewhere\n\n- [ ] Theirs\n" };
    await act(async () => { await useStore.getState().reloadNote(path); });
    await settle();
    expect(dialog()).toBeNull();
  });

  it("gets out of the way of a conflict, keeping what was written", async () => {
    await openFile();
    await click(card());
    await openTitle();
    await type(titleField(), "Mine");
    await act(async () => { useStore.getState().handleExternalChange({ path, kind: "modified" }); });
    expect(dialog()).toBeNull();
    const keep = [...host.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Keep mine"))!;
    await click(keep);
    expect(writes[writes.length - 1]).toContain("- [ ] Mine\n");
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
