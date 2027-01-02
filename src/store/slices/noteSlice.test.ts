import { beforeEach, describe, expect, it, vi } from "vitest";
import * as T from "@/lib/tabs";
import { registerEditor } from "@/lib/fileChanges";

const invoke = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@/components/ConfirmDialog", () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError }) }));

import { confirmDialog as ask } from "@/components/ConfirmDialog";
import { useStore } from "@/store";

import { NEW_BOARD, NEW_BOARD_BODY } from "@/lib/board";

const initial = useStore.getState();
const note = (path: string) => ({
	id: path, path, title: path, body: "", preview: "", tags: [], created: null, updated: null,
});

beforeEach(() => {
	useStore.setState(initial, true);
	toastError.mockReset();
	invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
		switch (cmd) {
			case "create_note": return note("untitled.md");
			case "read_note": return note(args.path);
			case "rename_folder": return "new";
			case "rename_note_file": return "Renamed.md";
			case "name_untitled_note": return "meeting-notes.md";
			case "discard_empty_note": return true;
			case "preview_link_updates": return { links: 0, files: 0 };
			default: return [];
		}
	});
});

describe("boards", () => {
	const property = { key: "kanban-plugin", value: "board", raw: "kanban-plugin: board", editable: true };
	const board = (path: string, body = "\n## Todo\n") => ({ ...note(path), body, properties: { status: "ok", yaml: "", entries: [property] } });
	const commands = () => invoke.mock.calls.map(([cmd]) => cmd);
	const reads = (body: string, other: (cmd: string, args: any) => unknown = () => undefined) => {
		const base = invoke.getMockImplementation()!;
		invoke.mockImplementation(async (cmd: string, args: any) => {
			const answer = other(cmd, args);
			if (answer !== undefined) return answer;
			return cmd === "read_note" ? board(args.path, body) : base(cmd, args);
		});
	};

	it("creates one with its property and columns", async () => {
		await useStore.getState().createBoard();
		expect(invoke).toHaveBeenCalledWith("write_note", { path: "untitled.md", content: NEW_BOARD, force: false });
	});

	it("renames the file for a title, rather than adding a heading", async () => {
		reads("\n## Todo\n");
		expect(await useStore.getState().commitTitle("untitled.md", "Release plan")).toBe(true);
		expect(invoke).toHaveBeenCalledWith("rename_note_file", { path: "untitled.md", name: "Release plan" });
		expect(commands()).not.toContain("set_note_title");
	});

	it("edits the heading of a board that has one", async () => {
		reads("# Sprint\n\n## Todo\n");
		await useStore.getState().commitTitle("plan.md", "Next sprint");
		expect(invoke).toHaveBeenCalledWith("set_note_title", { path: "plan.md", title: "Next sprint" });
		expect(commands()).not.toContain("rename_note_file");
	});

	it("turns an empty titled note into a board named after the title", async () => {
		reads("# Sprint\n");
		await useStore.getState().makeBoard("untitled.md");
		expect(invoke).toHaveBeenCalledWith("rename_note_file", { path: "untitled.md", name: "Sprint" });
		expect(invoke).toHaveBeenCalledWith("write_note", { path: "Renamed.md", content: NEW_BOARD_BODY, force: false });
		expect(invoke).toHaveBeenCalledWith("set_property", { path: "Renamed.md", key: "kanban-plugin", value: { kind: "scalar", value: "board" } });
	});

	it("leaves the note as it was when the file can't take the title", async () => {
		reads("# Sprint\n", (cmd) => (cmd === "rename_note_file" ? Promise.reject("That name is taken") : undefined));
		await useStore.getState().makeBoard("untitled.md");
		expect(commands()).not.toContain("write_note");
		expect(toastError).toHaveBeenCalled();
	});

	it("never replaces a note that has text", async () => {
		reads("# Sprint\n\nNotes\n");
		await useStore.getState().makeBoard("untitled.md");
		expect(commands()).not.toContain("write_note");
		expect(commands()).not.toContain("rename_note_file");
	});
});

describe("note files", () => {
	it("opens a new note in the active tab", async () => {
		await useStore.getState().createNote();
		expect(T.activeTab(useStore.getState().tabsState).path).toBe("untitled.md");
		expect(useStore.getState().activeNote?.path).toBe("untitled.md");
	});

	it("makes a note beside a loose file at its absolute path", async () => {
		useStore.setState({ target: { kind: "file", path: "/notes/sub/brigada.md" } });
		await useStore.getState().createNote();
		const s = useStore.getState();
		expect(T.activeTab(s.tabsState).path).toBe("/notes/sub/untitled.md");
		expect(s.activeNote?.path).toBe("/notes/sub/untitled.md");
		expect(s.noteCache["/notes/sub/untitled.md"]).toBeDefined();
	});

	it("starts a note beside a loose file from a new tab", () => {
		const createNote = vi.fn(async () => null);
		useStore.setState({
			target: { kind: "file", path: "/notes/sub/brigada.md" },
			tabsState: T.initialTabs("/notes/sub/brigada.md"),
			createNote,
		});
		useStore.getState().newTab();
		expect(createNote).toHaveBeenCalledOnce();
		expect(T.activeTab(useStore.getState().tabsState).path).toBeNull();
	});

	it("carries open tabs and per-note state through a folder rename", async () => {
		await useStore.getState().openNote("old/a.md");
		useStore.setState({
			noteEditMode: { "old/a.md": true },
			isRawMode: { "old/a.md": true },
			propertiesCollapsed: { "old/a.md": true },
			referencesOpen: { "old/a.md": true },
			expandedFolders: ["old", "older"],
		});
		await useStore.getState().renameFolder("old", "new");
		const s = useStore.getState();
		expect(T.activeTab(s.tabsState).path).toBe("new/a.md");
		expect(s.activeNote?.path).toBe("new/a.md");
		expect(s.noteEditMode).toEqual({ "new/a.md": true });
		expect(s.isRawMode).toEqual({ "new/a.md": true });
		expect(s.propertiesCollapsed).toEqual({ "new/a.md": true });
		expect(s.referencesOpen).toEqual({ "new/a.md": true });
		expect(s.expandedFolders).toEqual(["new", "older"]);
	});

	it("follows a rename another program made, without writing the old path back", async () => {
		await useStore.getState().openNote("projects/plan.md");
		useStore.setState({ noteEditMode: { "projects/plan.md": true }, noteScrollPositions: { "projects/plan.md": 480 } });
		// An open editor with typing not yet saved.
		const followed: string[] = [];
		const unregister = registerEditor({
			path: () => followed[followed.length - 1] ?? "projects/plan.md",
			content: () => "# Plan\n\nTyped just now",
			unsaved: () => true,
			blocked: () => false,
			markSaved: () => () => {},
			follow: (to) => followed.push(to),
		});
		invoke.mockClear();
		await useStore.getState().followExternalMove("projects", "work");
		unregister();
		const s = useStore.getState();
		expect(followed).toEqual(["work/plan.md"]);
		expect(T.activeTab(s.tabsState).path).toBe("work/plan.md");
		expect(s.activeNote?.path).toBe("work/plan.md");
		// What was typed stays with the note at its new path.
		expect(s.activeNote?.body).toBe("# Plan\n\nTyped just now");
		expect(s.noteEditMode).toEqual({ "work/plan.md": true });
		expect(s.noteScrollPositions).toEqual({ "work/plan.md": 480 });
		const writes = invoke.mock.calls.filter(([cmd]) => cmd === "write_note");
		expect(writes).toEqual([]);
	});

	it("renaming a note that isn't open leaves the active tab alone", async () => {
		await useStore.getState().openNote("reading.md");
		await useStore.getState().renameFile("other.md", "Renamed");
		expect(T.activeTab(useStore.getState().tabsState).path).toBe("reading.md");
	});

	it("starts a new note in its title, ready to edit", async () => {
		await useStore.getState().createNote();
		const s = useStore.getState();
		expect(s.focusTitlePath).toBe("untitled.md");
		expect(s.noteEditMode["untitled.md"]).toBe(true);
	});

	it("names an untitled file from its first title and fixes links without asking", async () => {
		const base = invoke.getMockImplementation()!;
		invoke.mockImplementation(async (cmd: string, args: any) =>
			cmd === "preview_link_updates" ? { links: 1, files: 1 } : base(cmd, args),
		);
		vi.mocked(ask).mockClear();
		await useStore.getState().openNote("untitled.md");
		expect(await useStore.getState().commitTitle("untitled.md", "Meeting Notes")).toBe(true);

		expect(invoke).toHaveBeenCalledWith("set_note_title", { path: "untitled.md", title: "Meeting Notes" });
		expect(T.activeTab(useStore.getState().tabsState).path).toBe("meeting-notes.md");
		await vi.waitFor(() =>
			expect(invoke).toHaveBeenCalledWith("apply_link_updates", { from: "untitled.md", to: "meeting-notes.md" }),
		);
		expect(ask).not.toHaveBeenCalled();
	});

	it("never renames a named file when its title changes", async () => {
		await useStore.getState().commitTitle("README.md", "My project");
		const commands = invoke.mock.calls.map(([cmd]) => cmd);
		expect(commands).toContain("set_note_title");
		expect(commands).not.toContain("name_untitled_note");
		expect(commands).not.toContain("rename_note_file");
	});

	it.each(["file", "folder"])("waits for automatic link updates on a chat %s rename", async (kind) => {
		const base = invoke.getMockImplementation()!;
		let finishLinks!: () => void;
		invoke.mockImplementation(async (cmd: string, args: any) => {
			if (cmd === "preview_link_updates") return { links: 2, files: 1 };
			if (cmd === "apply_link_updates") return new Promise<void>((resolve) => { finishLinks = resolve; });
			return base(cmd, args);
		});
		vi.mocked(ask).mockClear();
		const renamed = vi.fn();
		let finished = false;
		const action = kind === "file" ? useStore.getState().renameFile : useStore.getState().renameFolder;
		const pending = action("old", "new", renamed, true).then(() => { finished = true; });
		await vi.waitFor(() => expect(finishLinks).toBeTypeOf("function"));
		expect(finished).toBe(false);
		expect(ask).not.toHaveBeenCalled();
		finishLinks();
		await pending;
		expect(renamed).toHaveBeenCalledWith(kind === "file" ? "Renamed.md" : "new");
	});

	it("asks before updating links after Rename file", async () => {
		const base = invoke.getMockImplementation()!;
		invoke.mockImplementation(async (cmd: string, args: any) =>
			cmd === "preview_link_updates" ? { links: 1, files: 1 } : base(cmd, args),
		);
		vi.mocked(ask).mockClear();
		expect(await useStore.getState().renameFile("other.md", "Renamed")).toBeNull();
		await vi.waitFor(() => expect(ask).toHaveBeenCalled());
	});

	it("hands a refused file name back to the dialog", async () => {
		invoke.mockImplementation(async (cmd: string) => {
			if (cmd === "rename_note_file") throw 'Invalid path: "b.md" already exists there';
			return [];
		});
		expect(await useStore.getState().renameFile("a.md", "b")).toBe('"b.md" already exists there');
		expect(toastError).not.toHaveBeenCalled();
	});

	it("says so when a move is refused, and moves no tab", async () => {
		await useStore.getState().openNote("a.md");
		invoke.mockImplementation(async (cmd: string) => {
			if (cmd === "move_entry") throw 'Invalid path: "a.md" already exists there';
			return [];
		});
		await useStore.getState().moveEntry("a.md", "f/a.md");
		expect(toastError).toHaveBeenCalledWith('Couldn\'t move "a.md"', { description: '"a.md" already exists there' });
		expect(T.activeTab(useStore.getState().tabsState).path).toBe("a.md");
	});
});

describe("leaving a note", () => {
	/** Its editor holds `text`, and says so with `leaveNote` after this. */
	const closeIt = (path: string, text = "") => {
		const gone = registerEditor({ path: () => path, content: () => text, unsaved: () => false, blocked: () => false, markSaved: () => () => {}, follow: () => {} });
		useStore.getState().closePathTab(path);
		gone();
	};

	it("removes a new note that was closed with nothing in it", async () => {
		await useStore.getState().createNote();
		closeIt("untitled.md");
		await useStore.getState().leaveNote("untitled.md", "\n");
		expect(invoke).toHaveBeenCalledWith("discard_empty_note", { path: "untitled.md" });
		expect(useStore.getState().noteCache["untitled.md"]).toBeUndefined();
	});

	it("waits for the last save before deciding", async () => {
		await useStore.getState().createNote();
		closeIt("untitled.md");
		let finish!: () => void;
		const saved = new Promise<void>((resolve) => (finish = resolve));
		const left = useStore.getState().leaveNote("untitled.md", "", saved);
		await Promise.resolve();
		expect(invoke).not.toHaveBeenCalledWith("discard_empty_note", expect.anything());
		finish();
		await left;
		expect(invoke).toHaveBeenCalledWith("discard_empty_note", { path: "untitled.md" });
	});

	it("keeps an empty note that is still open, or wasn't made here", async () => {
		await useStore.getState().createNote();
		await useStore.getState().leaveNote("untitled.md", "");
		await useStore.getState().leaveNote("untitled-3.md", "");
		expect(invoke).not.toHaveBeenCalledWith("discard_empty_note", expect.anything());
	});

	it("never removes a note with a name of its own", async () => {
		await useStore.getState().leaveNote("plans.md", "");
		expect(invoke).not.toHaveBeenCalledWith("discard_empty_note", expect.anything());
	});

	it("names an untitled note after the title it got in its body", async () => {
		await useStore.getState().createNote();
		closeIt("untitled.md", "# Meeting Notes\n\nAgenda");
		await useStore.getState().leaveNote("untitled.md", "# Meeting Notes\n\nAgenda");
		expect(invoke).toHaveBeenCalledWith("name_untitled_note", { path: "untitled.md" });
		expect(invoke).not.toHaveBeenCalledWith("discard_empty_note", expect.anything());
	});

	it("leaves an untitled note with text but no title as it is", async () => {
		await useStore.getState().createNote();
		closeIt("untitled.md", "Just a thought");
		await useStore.getState().leaveNote("untitled.md", "Just a thought");
		expect(invoke).not.toHaveBeenCalledWith("name_untitled_note", expect.anything());
		expect(invoke).not.toHaveBeenCalledWith("discard_empty_note", expect.anything());
	});
});

describe("history", () => {
	it("goes back and forward in the active tab, through links too", async () => {
		await useStore.getState().openNote("a.md");
		await useStore.getState().linkNavigate("b.md");
		useStore.getState().goBack();
		expect(T.activeTab(useStore.getState().tabsState).path).toBe("a.md");
		useStore.getState().goForward();
		expect(T.activeTab(useStore.getState().tabsState).path).toBe("b.md");
	});

	it("forgets a new note removed for being left empty", async () => {
		await useStore.getState().openNote("a.md");
		await useStore.getState().createNote();
		await useStore.getState().openNote("b.md");
		await useStore.getState().leaveNote("untitled.md", "");
		expect(T.activeTab(useStore.getState().tabsState).back).toEqual([{ path: "a.md" }]);
	});
});



describe("PDF tabs", () => {
  it("opens beside a note and restores focus without reading the PDF as Markdown", async () => {
    await useStore.getState().openNote("notes.md");
    invoke.mockClear();
    await useStore.getState().openNote("References/Report.PDF", "side");
    expect(T.focusedPath(useStore.getState().tabsState)).toBe("References/Report.PDF");
    expect(useStore.getState().activeNote).toBeNull();
    expect(useStore.getState().tabsState.groups).toHaveLength(2);
    await useStore.getState().prefetchNote("References/Report.PDF");
    await useStore.getState().fetchNote("References/Report.PDF");
    expect(invoke).not.toHaveBeenCalled();
    useStore.getState().focusGroup(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(useStore.getState().activeNote?.path).toBe("notes.md");
    useStore.getState().focusGroup(1);
    expect(useStore.getState().activeNote).toBeNull();
  });

  it("does not let a pending Markdown read replace a newly opened PDF", async () => {
    let finish!: (value: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = useStore.getState().openNote("slow.md");
    await useStore.getState().openNote("report.pdf");
    finish(note("slow.md"));
    await pending;
    expect(T.focusedPath(useStore.getState().tabsState)).toBe("report.pdf");
    expect(useStore.getState().activeNote).toBeNull();
  });

  it("restores a PDF tab from the saved workspace", async () => {
    useStore.setState({ tabsState: T.fromSaved({ groups: [["report.pdf"]], activeIndex: [0], focused: 0, ratio: 0.5 }, () => true)! });
    await useStore.getState().syncFocusedNote();
    expect(T.focusedPath(useStore.getState().tabsState)).toBe("report.pdf");
    expect(useStore.getState().activeNote).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
