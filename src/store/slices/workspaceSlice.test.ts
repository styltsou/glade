import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerEditor } from "@/lib/fileChanges";
import * as T from "@/lib/tabs";

const invoke = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError }) }));

import { useStore } from "@/store";

const initial = useStore.getState();
const unregister: (() => void)[] = [];
const note = (path: string) => ({
  id: path, path, title: path, body: "edited", preview: "", tags: [], created: null, updated: null,
});

beforeEach(() => {
  useStore.setState(initial, true);
  invoke.mockReset().mockImplementation(async (cmd: string, args: { path: string }) => {
    if (cmd === "read_note") return note(args.path);
    return [];
  });
  toastError.mockReset();
});

afterEach(() => {
  unregister.splice(0).forEach((remove) => remove());
});

function mountEditor(path: string, blocked = false) {
  let saved = "old";
  unregister.push(registerEditor({
    path: () => path,
    content: () => "edited",
    unsaved: () => saved !== "edited",
    blocked: () => blocked,
    markSaved: (content) => {
      const previous = saved;
      saved = content;
      return () => { saved = previous; };
    },
    follow: () => {},
  }));
}

describe("opening another root", () => {
  it("saves both panes and the old folder's UI before asking the backend to open the path", async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" }, uiLoadedFor: "/old" });
    mountEditor("a.md");
    mountEditor("b.md");

    await useStore.getState().openPath("/new");

    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
      "write_note", "read_note", "write_note", "read_note", "save_workspace_ui", "open_path_cmd", "get_home_data",
    ]);
    expect(invoke).toHaveBeenCalledWith("write_note", { path: "a.md", content: "edited", force: false });
    expect(invoke).toHaveBeenCalledWith("write_note", { path: "b.md", content: "edited", force: false });
    expect(invoke).toHaveBeenCalledWith("open_path_cmd", { path: "/new" });
  });

  it("keeps the current folder when unsaved edits cannot be written", async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" } });
    mountEditor("a.md");
    invoke.mockRejectedValue(new Error("disk full"));

    await useStore.getState().openPath("/new");

    expect(invoke).not.toHaveBeenCalledWith("open_path_cmd", expect.anything());
    expect(useStore.getState().target?.path).toBe("/old");
    expect(toastError).toHaveBeenCalledWith("Couldn't open path", { description: "Error: disk full" });
  });

  it("keeps a conflicting editor open for resolution", async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" } });
    mountEditor("a.md", true);

    await useStore.getState().openPath("/new");

    expect(invoke).not.toHaveBeenCalled();
    expect(useStore.getState().workspaceError).toContain("Resolve the change on disk");
  });

  it("leaves Home without reloading when its current folder is selected again", async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" }, homeOpen: true });

    await useStore.getState().openPath("/old");

    expect(useStore.getState().homeOpen).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("drops the old root's closed tabs, filters, and errors when applying a new target", async () => {
    useStore.setState({
      target: { kind: "folder", path: "/old" },
      closedTabs: [{ path: "a.md" }],
      sidebarQuery: "old query",
      activeTagFilters: ["old-tag"],
      searchResults: [note("a.md")],
      workspaceError: "old error",
      vaultError: "old error",
      pollExternal: true,
    });

    await useStore.getState().applyTarget({ kind: "file", path: "/new/a.md" });

    const state = useStore.getState();
    expect(state.closedTabs).toEqual([]);
    expect(state.sidebarQuery).toBe("");
    expect(state.activeTagFilters).toEqual([]);
    expect(state.searchResults).toEqual([]);
    expect(state.workspaceError).toBeNull();
    expect(state.vaultError).toBeNull();
    expect(state.pollExternal).toBe(false);
    expect(T.activeTab(state.tabsState).path).toBe("/new/a.md");
  });

  it("ignores a note read that finishes after its root was replaced", async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" } });
    let finish!: (value: ReturnType<typeof note>) => void;
    invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const loading = useStore.getState().loadNote("a.md");

    await useStore.getState().applyTarget({ kind: "file", path: "/new/current.md" });
    finish(note("a.md"));
    await loading;

    expect(useStore.getState().activeNote?.path).toBe("/new/current.md");
    expect(useStore.getState().noteCache["a.md"]).toBeUndefined();
  });

  it("keeps a loose file open, under its folder path, while its containing folder opens", async () => {
    const file = "/notes/sub/a.md";
    invoke.mockImplementation(async (cmd: string, args: { path?: string }) => {
      if (cmd === "read_note") return note(args.path!);
      if (cmd === "get_workspace_ui") {
        return { expanded_folders: [], last_file: null, edit_mode: {}, scroll: {}, tabs: [], active_tab: 0, focused_pane: 0 };
      }
      if (cmd === "legacy_cleanup_pending") return false;
      return [];
    });
    useStore.setState({
      target: { kind: "file", path: file },
      activeNote: note(file),
      noteCache: { [file]: note(file) },
      tabsState: T.initialTabs(file),
      noteEditMode: { [file]: true },
      noteScrollPositions: { [file]: 120 },
      pendingFile: file,
    });

    await useStore.getState().applyTarget({ kind: "folder", path: "/notes/sub" });

    const state = useStore.getState();
    expect(state.target).toEqual({ kind: "folder", path: "/notes/sub" });
    expect(state.pendingFile).toBeNull();
    expect(T.activeTab(state.tabsState).path).toBe("a.md");
    expect(state.activeNote?.path).toBe("a.md");
    expect(state.noteEditMode["a.md"]).toBe(true);
    expect(state.noteScrollPositions["a.md"]).toBe(120);
    expect(state.noteCache[file]).toBeUndefined();
  });

  it("does not discard an empty note because a note with its name was created in the previous root", async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" } });
    invoke.mockImplementationOnce(async () => note("untitled.md"));
    await useStore.getState().createNote();

    await useStore.getState().applyTarget({ kind: "file", path: "/new/current.md" });
    await useStore.getState().leaveNote("untitled.md", "");

    expect(invoke).not.toHaveBeenCalledWith("discard_empty_note", expect.anything());
  });
});

describe("disk cache refresh", () => {
  it("evicts changed background notes but retains the mounted editor's source for conflict handling", () => {
    useStore.setState({ target: { kind: "folder", path: "/notes" }, noteCache: { "open.md": note("open.md"), "background.md": note("background.md") } });
    mountEditor("open.md");
    useStore.getState().handleExternalChange({ path: "/notes/open.md", kind: "modified" });
    useStore.getState().handleExternalChange({ path: "/notes/background.md", kind: "modified" });
    expect(useStore.getState().noteCache["open.md"]).toBeDefined();
    expect(useStore.getState().noteCache["background.md"]).toBeUndefined();
    expect(Object.keys(useStore.getState().externalChanges)).toEqual(["/notes/open.md", "/notes/background.md"]);
  });

  it("refreshes tree, tags, folder cards and pins and expires cached background content", async () => {
    useStore.setState({ target: { kind: "folder", path: "/notes" }, tabsState: T.rootTabs(), noteCache: { "background.md": note("background.md") } });
    await useStore.getState().refreshTree(true);
    expect(useStore.getState().noteCache).toEqual({});
    expect(invoke).toHaveBeenCalledWith("list_vault", { refresh: true });
    for (const command of ["list_tags", "get_notes_in_folder", "get_pinned_notes"]) {
      expect(invoke.mock.calls.some(([name]) => name === command)).toBe(true);
    }
  });

  it("does not let a preview fetch revive stale content after a disk event", async () => {
    useStore.setState({ target: { kind: "folder", path: "/notes" } });
    let finish!: (value: ReturnType<typeof note>) => void;
    invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const fetching = useStore.getState().prefetchNote("a.md");
    useStore.getState().handleExternalChange({ path: "/notes/a.md", kind: "modified" });
    finish(note("a.md"));
    await fetching;
    expect(useStore.getState().noteCache["a.md"]).toBeUndefined();
  });

  it("does not restore old search results after a newer search or disk change", async () => {
    const pending: ((value: ReturnType<typeof note>[]) => void)[] = [];
    invoke.mockImplementation(() => new Promise((resolve) => { pending.push(resolve); }));
    const old = useStore.getState().searchNotes("old");
    const recent = useStore.getState().searchNotes("recent");
    pending[1]([note("recent.md")]);
    await recent;
    pending[0]([note("old.md")]);
    await old;
    expect(useStore.getState().searchResults[0].path).toBe("recent.md");
    const beforeDiskChange = useStore.getState().searchNotes("old");
    useStore.getState().handleExternalChange({ path: "/notes/a.md", kind: "modified" });
    pending[2]([note("old.md")]);
    await beforeDiskChange;
    expect(useStore.getState().searchResults[0].path).toBe("recent.md");
  });
});

describe("recent files", () => {
  const saved = { expanded_folders: [], last_file: null, edit_mode: {}, scroll: {}, tabs: [], active_tab: 0, focused_pane: 0 };

  it("remembers every file shown in the folder, PDFs included, newest first", async () => {
    useStore.setState({ target: { kind: "folder", path: "/notes" }, uiLoadedFor: "/notes" });
    const s = useStore.getState();
    await s.openNote("a.md");
    await s.openNote("paper.pdf", "tab");
    await s.openNote("b.md", "tab");
    await s.openNote("/elsewhere/loose.md", "tab");
    expect(useStore.getState().recentPaths).toEqual(["b.md", "paper.pdf", "a.md"]);

    // Going back to a tab counts too.
    const { tabsState } = useStore.getState();
    s.activateTab(0, tabsState.groups[0].tabs.find((t) => t.path === "paper.pdf")!.id);
    expect(useStore.getState().recentPaths).toEqual(["paper.pdf", "b.md", "a.md"]);

    await s.saveWorkspaceUi();
    expect(invoke).toHaveBeenCalledWith("save_workspace_ui", {
      ui: expect.objectContaining({ recent_files: ["paper.pdf", "b.md", "a.md"] }),
    });
  });

  it("puts files opened while the folder loads ahead of the saved ones", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "get_workspace_ui" ? { ...saved, recent_files: ["a.md", "b.md"] } : []));
    useStore.setState({ target: { kind: "folder", path: "/notes" }, recentPaths: ["b.md"] });
    await useStore.getState().restoreWorkspaceUi("/notes");
    expect(useStore.getState().recentPaths).toEqual(["b.md", "a.md"]);
  });

  it("follows a renamed folder", async () => {
    useStore.setState({ target: { kind: "folder", path: "/notes" }, recentPaths: ["old/a.md", "b.md"] });
    await useStore.getState().followExternalMove("old", "new");
    expect(useStore.getState().recentPaths).toEqual(["new/a.md", "b.md"]);
  });
});

describe("closing the folder", () => {
  const close = async () => {
    useStore.setState({ target: { kind: "folder", path: "/old" }, uiLoadedFor: "/old" });
    await useStore.getState().closeTarget();
    return invoke.mock.calls.map(([cmd]) => cmd);
  };

  it("saves what was just typed while the folder is still open", async () => {
    mountEditor("a.md");
    const calls = await close();
    expect(invoke).toHaveBeenCalledWith("write_note", { path: "a.md", content: "edited", force: false });
    expect(calls.indexOf("write_note")).toBeLessThan(calls.indexOf("close_target"));
    expect(calls.indexOf("save_workspace_ui")).toBeLessThan(calls.indexOf("close_target"));
    expect(useStore.getState().target).toBeNull();
  });

  it("stays open when that can't be saved", async () => {
    mountEditor("a.md", true);
    expect(await close()).not.toContain("close_target");
    expect(useStore.getState().target).toEqual({ kind: "folder", path: "/old" });
    expect(toastError).toHaveBeenCalledOnce();
  });

  it("closes one that is gone from the disk", async () => {
    mountEditor("a.md", true);
    useStore.setState({ rootMissing: true });
    const calls = await close();
    expect(calls).toContain("close_target");
    expect(calls).not.toContain("save_workspace_ui");
    expect(useStore.getState().target).toBeNull();
  });
});
