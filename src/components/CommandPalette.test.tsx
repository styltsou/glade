import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import { CommandPalette } from "./CommandPalette";
import { PropertiesPanel } from "./editor/PropertiesPanel";
import { PaneProvider } from "./editor/PaneContext";
import { TooltipProvider } from "./ui/tooltip";
import { initialTabs, openInActive, openFolderToTheSide, openToTheSide } from "@/lib/tabs";
import type { NoteData } from "@/types";

const initial = useStore.getState();

it("opens the global graph from actions only when a folder is open", async () => {
  const openGraph = vi.fn();
  useStore.setState({ target: { kind: "folder", path: "/notes" }, openGraph });
  await openActions();
  await act(async () => typeRaw("open graph"));
  await key({ key: "Enter" });
  expect(openGraph).toHaveBeenCalledOnce();
  await act(async () => useStore.setState({ target: { kind: "file", path: "/notes/a.md" } }));
  await openActions();
  await act(async () => typeRaw("open graph"));
  expect(items().some((el) => el.textContent === "Open graph")).toBe(false);
});

it("syncs from the actions only a folder that syncs, and hides sync where there is none", async () => {
  const syncNow = vi.fn(async () => {});
  const labels = () => items().map((el) => el.textContent);
  useStore.setState({ target: { kind: "folder", path: "/notes" }, syncNow, sync: null });
  await openActions();
  await act(async () => typeRaw("sync"));
  expect(labels()).toEqual([]);
  await act(async () => useStore.setState({ sync: { providers: [], folder: null } }));
  expect(labels()).toEqual(["Sync settings"]);
  await act(async () => useStore.getState().setSyncFolder({ provider: "google_drive", remote_id: "r0", remote_name: "Notes", state: "synced", last_synced: null, progress: null, message: null, stuck: false, deletions: null, skipped: [] }));
  expect(labels()).toEqual(["Sync now", "Pause syncing", "Sync settings"]);
  await act(async () => typeRaw("sync now"));
  await key({ key: "Enter" });
  expect(syncNow).toHaveBeenCalledOnce();

  const pauseSync = vi.fn(async () => {});
  await act(async () => useStore.setState((s) => ({ pauseSync, sync: { providers: [], folder: { ...s.sync!.folder!, state: "paused" } } })));
  await openActions();
  await act(async () => typeRaw("syncing"));
  expect(labels()).toEqual(["Resume syncing", "Sync settings"]);
  await key({ key: "Enter" });
  expect(pauseSync).toHaveBeenCalledWith(false);
});

it("reruns an open full-text search after filesystem changes", async () => {
  const searchNotes = vi.fn(async () => {});
  useStore.setState({ target: { kind: "folder", path: "/notes" }, searchNotes });
  await act(async () => root.render(<CommandPalette />));
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await act(async () => typeRaw("changed content"));
  await vi.waitFor(() => expect(searchNotes).toHaveBeenCalledWith("changed content"));
  searchNotes.mockClear();
  await act(async () => useStore.setState((s) => ({ filesVersion: s.filesVersion + 1 })));
  await vi.waitFor(() => expect(searchNotes).toHaveBeenCalledWith("changed content"));
});
let host: HTMLDivElement;
let root: Root;

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const items = () => [...document.querySelectorAll("[cmdk-item]")];
const selected = () => items().filter((el) => el.getAttribute("aria-selected") === "true").map((el) => el.textContent ?? "");
const input = () => document.querySelector<HTMLInputElement>("[cmdk-input]")!;

/** Types the way a user does, outside act, so the DOM can be read in the committed frame before later ticks. */
function typeRaw(value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  set.call(input(), value);
  input().dispatchEvent(new Event("input", { bubbles: true }));
}

async function key(init: KeyboardEventInit, target: EventTarget = input()) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
}

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  useStore.setState({ ...initial, homeOpen: true });
});

afterEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
  vi.unstubAllGlobals();
});

async function openActions(content: ReactNode = <CommandPalette />) {
  await act(async () => {
    root.render(content);
  });
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await key({ key: "Tab" });
}

async function openThemes() {
  await openActions();
  await act(async () => typeRaw("change theme"));
  await key({ key: "Enter" });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
}

/** The frame the user sees right after a keystroke, and again once everything has settled. */
async function frames(query: string) {
  typeRaw(query);
  const committed = { selected: selected(), first: items()[0]?.textContent ?? null };
  await tick(30);
  return { committed, settled: { selected: selected(), first: items()[0]?.textContent ?? null } };
}

describe("CommandPalette actions search", () => {
  it("highlights the command whose current label matches, not just its stable label", async () => {
    await openActions();
    await act(async () => typeRaw("close"));
    // Home is open, so "Go to Home" reads "Close Home" and is only found through that live label.
    expect(selected()).toHaveLength(1);
    expect(selected()[0]).toContain("Close Home");
  });

  it("matches only the label the row shows, not the stable one behind it", async () => {
    await openActions();
    // Home is open, so the row reads "Close Home"; its stable label "Go to Home" must not match "go".
    await act(async () => typeRaw("go"));
    expect(items().map((el) => el.textContent).join("|")).not.toContain("Close Home");
    await act(async () => typeRaw("cl"));
    expect(selected()[0]).toContain("Close Home");
  });

  it("has the best match highlighted in the very frame the keystroke renders", async () => {
    await openActions();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
    for (const query of ["o", "op", "close", "keyboard"]) {
      const { committed, settled } = await frames(query);
      expect(committed.selected, `highlight in the first frame for "${query}"`).toHaveLength(1);
      expect(committed.selected[0]).toBe(committed.first);
      expect(settled).toEqual(committed);
    }
  });

  it("returns to the first command when the query is cleared", async () => {
    await openActions();
    const first = selected()[0];
    await act(async () => typeRaw("keyboard"));
    expect(selected()[0]).toContain("Keyboard shortcuts");
    await act(async () => typeRaw(""));
    expect(selected()).toEqual([first]);
  });
});

function setupSplitNotes() {
  const note = (path: string, title: string): NoteData => ({
    id: path, path, title, tags: [], created: null, updated: null, body: "", preview: "",
    properties: { status: "none", yaml: "", entries: [] },
  });
  const left = note("left.md", "Left note");
  const right = note("right.md", "Right note");
  useStore.setState({
    target: { kind: "folder", path: "/notes" },
    homeOpen: false,
    activeNote: right,
    noteCache: { [left.path]: left, [right.path]: right },
    tabsState: openToTheSide(initialTabs(left.path), right.path),
    propertiesCollapsed: {},
    addPropertyPath: null,
  });
  return { left, right };
}

describe("CommandPalette current note actions", () => {
  it("shows default note actions together under the focused note's title", async () => {
    setupSplitNotes();
    await openActions();
    const group = [...document.querySelectorAll("[cmdk-group]")].find((el) =>
      el.querySelector("[cmdk-group-heading]")?.firstElementChild?.firstElementChild?.textContent === "Current note",
    )!;
    const heading = group.querySelector("[cmdk-group-heading]")!;
    expect(heading.querySelector(".text-right")?.textContent).toBe("Right note");
    expect(heading.textContent).not.toContain("·");
    expect([...group.querySelectorAll("[cmdk-item]")].map((el) => el.getAttribute("data-value")))
      .toEqual(["Rename file", "Duplicate note", "Toggle reading mode", "Toggle raw markdown", "Delete"]);
    expect(items().filter((el) => el.getAttribute("data-value") === "Rename file")).toHaveLength(1);
    for (const hidden of ["Add property", "Toggle table of contents", "Toggle links panel"]) {
      expect(items().some((el) => el.getAttribute("data-value") === hidden)).toBe(false);
    }
    expect(selected()[0]).toContain("Rename file");
  });

  it("says that opening a folder means another one only while one is open", async () => {
    setupSplitNotes();
    await openActions();
    const label = () => document.querySelector('[cmdk-item][data-value="Open folder"]')?.textContent;
    expect(label()).toContain("Open another folder");
    await act(async () => useStore.setState({ target: null, activeNote: null, homeOpen: true }));
    expect(label()).toContain("Open folder");
  });

  it("follows the focused pane, even before its note is the active one", async () => {
    setupSplitNotes();
    await openActions();
    const heading = () => document.querySelector("[cmdk-group-heading]")!.textContent;
    expect(heading()).toContain("Right note");
    // The pane on the left has focus and shows its note; the store has yet to catch up.
    await act(async () => useStore.setState((s) => ({ activeNote: null, tabsState: { ...s.tabsState, focused: 0 } })));
    expect(heading()).toContain("Current note");
    expect(heading()).toContain("Left note");
    expect(items()[0].textContent).toContain("Rename file");
  });

  it("offers a focused folder overview's own actions first, not those of the note beside it", async () => {
    setupSplitNotes();
    useStore.setState((s) => ({ activeNote: null, currentFolder: "Ideas", tabsState: openFolderToTheSide({ ...s.tabsState, focused: 0 }, "Ideas") }));
    await openActions();
    expect(document.querySelector("[cmdk-group-heading]")!.textContent).toBe("Current folderIdeas");
    expect(items().slice(0, 3).map((el) => el.textContent)).toEqual([
      expect.stringContaining("Rename folder"), expect.stringContaining("Delete folder"), expect.stringContaining("New note"),
    ]);
    expect(items().filter((el) => el.getAttribute("data-value") === "Delete")).toHaveLength(1);
  });

  it("runs an action from its shortcut while the actions are showing", async () => {
    setupSplitNotes();
    const openRename = vi.fn();
    useStore.setState({ openRename, sidebarCollapsed: false });
    await openActions();
    await key({ key: "F2", code: "F2" });
    expect(openRename).toHaveBeenCalledExactlyOnceWith("right.md");
    expect(input()).toBeNull();

    // The list of files shows no shortcuts, and takes none.
    await key({ key: "k", code: "KeyK", ctrlKey: true }, window);
    await key({ key: "b", code: "KeyB", ctrlKey: true });
    expect(useStore.getState().sidebarCollapsed).toBe(false);
    await key({ key: "Tab" });
    await key({ key: "b", code: "KeyB", ctrlKey: true });
    expect(useStore.getState().sidebarCollapsed).toBe(true);
  });

  it("asks in the row before Ctrl+D deletes, even when a search hides it", async () => {
    setupSplitNotes();
    const deleteEntry = vi.fn(async () => null);
    useStore.setState({ deleteEntry });
    const ctrlD = { key: "d", code: "KeyD", ctrlKey: true };
    const row = () => document.querySelector('[cmdk-item][data-value="Delete"]');
    await openActions();
    expect(row()!.className).not.toContain("text-destructive");
    await act(async () => typeRaw("keyboard"));
    expect(row()).toBeNull();
    await key(ctrlD);
    expect(deleteEntry).not.toHaveBeenCalled();
    expect(selected()).toEqual([expect.stringContaining("again to move “Right note” to the trash")]);
    expect(row()!.className).toContain("text-destructive");
    // Holding the keys down is not a second press.
    await key({ ...ctrlD, repeat: true });
    expect(deleteEntry).not.toHaveBeenCalled();
    await key(ctrlD);
    expect(deleteEntry).toHaveBeenCalledExactlyOnceWith("right.md");
  });

  it("says which folder new things go in, and puts them there", async () => {
    setupSplitNotes();
    const createNote = vi.fn(async () => null);
    useStore.setState({ createNote });
    await openActions();
    const create = () => [...document.querySelectorAll("[cmdk-group-heading]")].map((el) => el.textContent).find((text) => text?.startsWith("Create"));
    // The note is at the top of the open folder.
    expect(create()).toBe("Create in notes");
    // Beside a note or a PDF further down.
    for (const path of ["Work/Plans/plan.md", "Work/Plans/plan.pdf"]) {
      await act(async () => useStore.setState({ currentFolder: null, tabsState: initialTabs(path) }));
      expect(create()).toBe("Create in Plans");
    }
    await key({ key: "n", code: "KeyN", ctrlKey: true });
    expect(createNote).toHaveBeenLastCalledWith("Work/Plans");
    await key({ key: "k", code: "KeyK", ctrlKey: true }, window);
    await key({ key: "Tab" });
    await act(async () => useStore.setState((s) => ({ activeNote: null, currentFolder: "Work/Ideas", tabsState: openFolderToTheSide({ ...s.tabsState, focused: 0 }, "Work/Ideas") })));
    expect(create()).toBe("Create in Ideas");
    await key({ key: "n", code: "KeyN", ctrlKey: true });
    expect(createNote).toHaveBeenLastCalledWith("Work/Ideas");
  });

  it("lists going back, forward and reopening a tab only when searched for", async () => {
    setupSplitNotes();
    const { tabsState } = useStore.getState();
    const visited = { back: [{ path: "a.md" }], forward: [{ path: "b.md" }] };
    useStore.setState({
      closedTabs: [{ path: "gone.md" }] as any,
      tabsState: { ...tabsState, groups: tabsState.groups.map((g) => ({ ...g, tabs: g.tabs.map((t) => ({ ...t, ...visited })) })) } as any,
    });
    await openActions();
    const listed = () => items().map((el) => el.getAttribute("data-value"));
    for (const name of ["Back", "Forward", "Reopen closed tab"]) {
      await act(async () => typeRaw(""));
      expect(listed()).not.toContain(name);
      await act(async () => typeRaw(name));
      expect(listed()).toContain(name);
    }
  });

  it("offers no table of contents or reading mode on a board, and leaves closing the folder to the main menu", async () => {
    setupSplitNotes();
    const board = {
      ...useStore.getState().activeNote!, body: "## Todo\n\n- [ ] One\n",
      properties: { status: "ok", yaml: "kanban-plugin: board", entries: [{ key: "kanban-plugin", value: "board" }] },
    } as unknown as NoteData;
    useStore.setState({ activeNote: board });
    await openActions();
    const listed = () => items().map((el) => el.getAttribute("data-value"));
    expect(listed()).toContain("Delete");
    expect(listed()).not.toContain("Toggle reading mode");
    await act(async () => typeRaw("contents"));
    expect(listed()).not.toContain("Toggle table of contents");
    await act(async () => typeRaw("close"));
    expect(items().map((el) => el.textContent).join("|")).not.toMatch(/Close (folder|“)/);
  });

  it.each([
    ["property", "Add property"], ["contents", "Show table of contents"],
    ["links", "Show links panel"],
  ])("finds the hidden note action when searching for %s", async (query, label) => {
    setupSplitNotes();
    await openActions();
    await act(async () => typeRaw(query));
    expect(items().some((el) => el.textContent?.includes(label))).toBe(true);
    expect(document.body.textContent).toContain("Current note");
    expect(document.body.textContent).toContain("Right note");
    await act(async () => typeRaw(""));
    expect(items().some((el) => el.textContent?.includes(label))).toBe(false);
  });

  it("keeps hidden actions available through shortcuts for the focused note", async () => {
    const { right } = setupSplitNotes();
    await openActions();
    await key({ key: "Escape" });
    await key({ key: "e", code: "KeyE", ctrlKey: true }, window);
    expect(useStore.getState().noteEditMode[right.path]).toBe(true);
    expect(useStore.getState().noteEditMode["left.md"]).toBeUndefined();
  });

  it("toggles the focused note's Markdown view from the palette and its shortcut", async () => {
    const { left, right } = setupSplitNotes();
    const rawAction = () => document.querySelector<HTMLElement>('[cmdk-item][data-value="Toggle raw markdown"]');
    const shortcut = { key: "R", code: "KeyR", ctrlKey: true, shiftKey: true };

    await openActions();
    expect(rawAction()?.textContent).toContain("Show raw markdown");
    expect([...rawAction()!.querySelectorAll("kbd")].map((cap) => cap.textContent)).toEqual(["Ctrl", "Shift", "R"]);
    await act(async () => rawAction()!.click());
    expect(useStore.getState().isRawMode[right.path]).toBe(true);

    await openActions();
    expect(rawAction()?.textContent).toContain("Show rich text");
    await key({ key: "Escape" });
    await key(shortcut, window);
    expect(useStore.getState().isRawMode[right.path]).toBe(false);
    await key(shortcut, window);
    expect(useStore.getState().isRawMode[right.path]).toBe(true);
    expect(useStore.getState().isRawMode[left.path]).toBeUndefined();
  });

  it("sends Add property only to the focused pane and resets it when changing notes", async () => {
    const { left, right } = setupSplitNotes();
    const setProperty = vi.fn(async () => {});
    useStore.setState({ setProperty });
    const panes = (rightPath = right.path) => <>
      <section data-pane="left"><PaneProvider value={{ path: left.path }}><PropertiesPanel /></PaneProvider></section>
      <section data-pane="right"><PaneProvider value={{ path: rightPath }}><PropertiesPanel /></PaneProvider></section>
    </>;
    await openActions(<TooltipProvider>{panes()}<CommandPalette /></TooltipProvider>);
    await act(async () => typeRaw("add property"));
    await key({ key: "Enter" });
    const leftPanel = host.querySelector('[data-pane="left"]')!;
    const rightPanel = host.querySelector('[data-pane="right"]')!;
    expect(leftPanel.querySelector('input[placeholder="Name"]')).toBeNull();
    expect(rightPanel.querySelector('input[placeholder="Name"]')).not.toBeNull();
    expect(document.activeElement).toBe(rightPanel.querySelector('input[placeholder="Name"]'));
    expect(useStore.getState().addPropertyPath).toBeNull();

    const typeIn = async (placeholder: string, value: string) => {
      const field = rightPanel.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return field;
    };
    await typeIn("Name", "status");
    const value = await typeIn("Value", "draft");
    await key({ key: "Enter" }, value);
    expect(setProperty).toHaveBeenCalledExactlyOnceWith("status", { kind: "scalar", value: "draft" }, right.path, "create");

    await act(async () => useStore.getState().setAddPropertyPath(right.path));
    expect(rightPanel.querySelector('input[placeholder="Name"]')).not.toBeNull();
    await act(async () => root.render(<TooltipProvider>{panes(left.path)}<CommandPalette /></TooltipProvider>));
    expect(rightPanel.querySelector('input[placeholder="Name"]')).toBeNull();
  });

  it("keeps folder commands available without a note group on a folder overview", async () => {
    useStore.setState({ target: { kind: "folder", path: "/notes" }, homeOpen: false, currentFolder: "Projects", activeNote: null });
    await openActions();
    expect(document.body.textContent).not.toContain("Current note");
    expect(items().some((el) => el.textContent?.includes("Rename folder"))).toBe(true);
    expect(items().some((el) => el.textContent?.includes("Delete folder"))).toBe(true);
  });
});

describe("CommandPalette empty state", () => {
  const openEmpty = async () => {
    const createNote = vi.fn(async () => null);
    useStore.setState({
      target: { kind: "folder", path: "/notes" },
      homeOpen: false,
      entries: [],
      currentFolder: null,
      recentPaths: [],
      searchResults: [],
      createNote,
    });
    await act(async () => root.render(<CommandPalette />));
    await key({ code: "KeyK", key: "k", ctrlKey: true }, window);
    return createNote;
  };
  const newNote = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "New note")!;

  it("offers a quiet new note button that works by keyboard and click", async () => {
    const createNote = await openEmpty();
    expect(document.body.textContent).toContain("No files in this folder yet.");
    const button = newNote();
    expect(button.tagName).toBe("BUTTON");
    expect(button.tabIndex).toBe(0);
    expect(button.dataset.variant).toBe("outline");
    act(() => button.focus());
    expect(document.activeElement).toBe(button);
    await act(async () => button.click());
    expect(createNote).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("makes a new note on Enter from the empty search", async () => {
    const createNote = await openEmpty();
    await key({ key: "Enter" });
    expect(createNote).toHaveBeenCalledExactlyOnceWith(undefined);
  });
});

describe("CommandPalette theme picker", () => {
  it("has the best match highlighted in the very frame the keystroke renders", async () => {
    await openThemes();
    for (const query of ["a", "ab", "gr"]) {
      const { committed, settled } = await frames(query);
      expect(committed.selected, `highlight in the first frame for "${query}"`).toHaveLength(1);
      expect(committed.selected[0]).toBe(committed.first);
      expect(settled).toEqual(committed);
    }
  });

  it("matches theme names, not the hidden value every row shares", async () => {
    await openThemes();
    const all = items().length;
    await frames("t");
    // Every value starts with "theme:"; only names containing a "t" should remain.
    expect(items().length).toBeLessThan(all);
    for (const el of items()) expect(el.textContent!.toLowerCase()).toContain("t");
  });

  it("says so when nothing matches", async () => {
    await openThemes();
    await frames("zzzzzz");
    expect(items()).toHaveLength(0);
    expect(document.body.textContent).toContain("No themes found.");
  });
});

describe("CommandPalette pointer", () => {
  const move = (target: Element, movement: number) => {
    const event = new Event("pointermove", { bubbles: true });
    Object.defineProperty(event, "movementX", { value: movement });
    Object.defineProperty(event, "movementY", { value: 0 });
    act(() => {
      target.dispatchEvent(event);
    });
  };

  it("does not pull the highlight onto the row under a parked pointer while the arrow keys are in use", async () => {
    await openActions();
    const [, second, third] = items();
    await key({ key: "ArrowDown" });
    const picked = selected();
    // The list scrolling under a still pointer makes the browser report a pointer-move with no real movement.
    move(third, 0);
    expect(selected()).toEqual(picked);

    // Once the mouse really moves, hovering selects again.
    move(second, 4);
    move(third, 4);
    expect(selected()[0]).toBe(third.textContent);
  });
});


it("offers file actions for a PDF and handles its rename and delete shortcuts", async () => {
  const openRename = vi.fn();
  const openDelete = vi.fn();
  useStore.setState({
    target: { kind: "folder", path: "/notes" }, homeOpen: false, activeNote: null,
    tabsState: initialTabs("Report.PDF"), openRename, openDelete,
  });
  await act(async () => root.render(<CommandPalette />));
  await key({ key: "F2", code: "F2" }, window);
  expect(openRename).toHaveBeenCalledWith("Report.PDF");
  await key({ key: "d", code: "KeyD", ctrlKey: true }, window);
  expect(openDelete).toHaveBeenCalledWith("Report.PDF", "Report.PDF");
  await openActions();
  expect(items().filter((el) => el.getAttribute("data-value") === "Rename file")).toHaveLength(1);
  expect(items().some((el) => el.getAttribute("data-value") === "Duplicate note")).toBe(false);
  expect(items().some((el) => el.getAttribute("data-value") === "Delete")).toBe(true);
});

describe("CommandPalette recent files", () => {
  const file = (path: string) => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [] });
  const paths = (heading: string) => {
    const group = [...document.querySelectorAll("[cmdk-group]")].find((g) => g.querySelector("[cmdk-group-heading]")?.textContent === heading);
    return [...(group?.querySelectorAll("[data-path]") ?? [])].map((el) => el.getAttribute("data-path"));
  };

  it("lists notes, boards and PDFs opened in the folder, without the one on screen or missing ones", async () => {
    useStore.setState({
      target: { kind: "folder", path: "/notes" },
      homeOpen: false,
      entries: ["a.md", "board.md", "paper.pdf", "outside.md", "z.md"].map(file),
      recentPaths: ["a.md", "paper.pdf", "gone.md", "board.md"],
      home: { pinned_folders: [], recent_folders: [], recent_files: ["/elsewhere/z.md", "/notes-old/z.md", "/notes/outside.md", "/notes/paper.pdf"].map((path) => ({ path, name: path, exists: true })) },
      tabsState: openInActive(initialTabs(), "a.md"),
    });
    await act(async () => root.render(<CommandPalette />));
    await key({ code: "KeyK", key: "k", ctrlKey: true }, window);
    expect(paths("Recent")).toEqual(["paper.pdf", "board.md", "outside.md"]);
    expect(paths("Other files")).toEqual(["a.md", "z.md"]);
  });

  it("leaves hidden PDFs out of recents and results, unless `type:pdf` asks for them", async () => {
    const recentPaths = ["paper.pdf", "plan.md"];
    useStore.setState({
      target: { kind: "folder", path: "/notes" },
      homeOpen: false,
      showPdfs: false,
      entries: ["plan.md", "paper.pdf", "plan.pdf"].map(file),
      recentPaths,
      searchNotes: vi.fn(async () => {}),
    });
    await act(async () => root.render(<CommandPalette />));
    await key({ code: "KeyK", key: "k", ctrlKey: true }, window);
    expect(paths("Recent")).toEqual(["plan.md"]);
    expect(paths("Other files")).toEqual([]);
    await act(async () => typeRaw("plan"));
    expect(paths("Results")).toEqual(["plan.md"]);
    await act(async () => typeRaw("type:pdf plan"));
    expect(paths("Results")).toEqual(["plan.pdf"]);
    // Only hidden: the list itself still has them, for when they are shown again.
    expect(useStore.getState().recentPaths).toBe(recentPaths);
    await act(async () => { typeRaw(""); useStore.getState().setShowPdfs(true); });
    expect(paths("Recent")).toEqual(["paper.pdf", "plan.md"]);
  });

  it("ranks an exact title over a folder match and marks what each file is", async () => {
    useStore.setState({
      target: { kind: "folder", path: "/notes" },
      homeOpen: false,
      entries: [{ ...file("roadmap/ideas.md"), name: "ideas" }, { ...file("roadmap.md"), name: "Roadmap", board: true }, file("the_roadmap.pdf")],
      searchNotes: vi.fn(async () => {}),
    });
    await act(async () => root.render(<CommandPalette />));
    await key({ code: "KeyK", key: "k", ctrlKey: true }, window);
    await act(async () => typeRaw("roadmap"));
    expect(paths("Results")).toEqual(["roadmap.md", "the_roadmap.pdf", "roadmap/ideas.md"]);
    expect(items().map((el) => el.querySelector("svg")?.getAttribute("aria-label"))).toEqual(["Board", "PDF", "Note"]);
  });

  it("filters by file type, offering the types while one is typed", async () => {
    const searchNotes = vi.fn(async () => {});
    useStore.setState({
      target: { kind: "folder", path: "/notes" },
      homeOpen: false,
      entries: [file("plan.md"), { ...file("plan-board.md"), board: true }, file("plan.pdf"), file("paper.pdf")],
      searchNotes,
    });
    await act(async () => root.render(<CommandPalette />));
    await key({ code: "KeyK", key: "k", ctrlKey: true }, window);
    await act(async () => typeRaw("type:"));
    expect(items().slice(0, 3).map((el) => el.textContent)).toEqual(["Notes1", "Boards1", "PDFs2"]);
    await act(async () => typeRaw("type:p"));
    expect(selected()).toEqual(["PDFs2"]);
    await key({ key: "Enter" });
    expect(input().value).toBe("type:pdf ");
    expect(paths("Results")).toEqual(["paper.pdf", "plan.pdf"]);
    await act(async () => typeRaw("type:board plan"));
    expect(paths("Results")).toEqual(["plan-board.md"]);
    // The text search gets the words, not the filter.
    await vi.waitFor(() => expect(searchNotes).toHaveBeenCalledWith("plan"));
    await act(async () => typeRaw("type:video plan"));
    expect(document.body.textContent).toContain("No files match.");
  });

  it("applies the type filter to matches in the text", async () => {
    const hit = (path: string): NoteData => ({
      id: path, path, title: path, tags: [], created: null, updated: null, body: "", preview: "about leeks",
      properties: { status: "none", yaml: "", entries: [] },
    });
    useStore.setState({
      target: { kind: "folder", path: "/notes" },
      homeOpen: false,
      entries: [file("a.md"), { ...file("b.md"), board: true }],
      searchNotes: vi.fn(async () => {}),
      searchResults: [hit("a.md"), hit("b.md")],
    });
    await act(async () => root.render(<CommandPalette />));
    await key({ code: "KeyK", key: "k", ctrlKey: true }, window);
    await act(async () => typeRaw("leeks type:board"));
    expect(paths("Results")).toEqual(["b.md"]);
  });
});
