import { beforeEach, expect, it, vi } from "vitest";
import { TurnChanges, creatablePath, toggleChanges } from "./assistantChanges";
import { parseEdits } from "./assistantEdits";
import type { AssistantSnapshot } from "./assistant";

// A small fake notes folder: files with their text, and folders.
const disk = vi.hoisted(() => ({ files: new Map<string, string>(), folders: new Set<string>() }));
const store = vi.hoisted(() => ({
  target: { kind: "folder", path: "/notes" } as { kind: string; path: string },
  deleteEntry: vi.fn(),
  refreshTree: vi.fn(),
}));
vi.mock("@/store", () => ({ useStore: { getState: () => store } }));
vi.mock("./assistant", () => ({ assistantEditorFor: () => undefined }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: { path: string; paths: string[]; content: string }) => {
    const parent = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    switch (command) {
      case "paths_exist": return args.paths.map((p) => disk.folders.has(p) || disk.files.has(p));
      case "create_folder":
        if (disk.folders.has(args.path)) throw new Error("Folder already exists");
        disk.folders.add(args.path); return;
      case "create_note_with":
        if (disk.files.has(args.path)) throw new Error("A file with that name already exists");
        if (parent(args.path) && !disk.folders.has(parent(args.path))) throw new Error("Its folder doesn't exist");
        disk.files.set(args.path, args.content);
        return { path: args.path, title: args.content.match(/^# (.*)$/m)?.[1] ?? args.path };
      case "remove_empty_folder":
        if ([...disk.files.keys(), ...disk.folders].some((p) => p.startsWith(`${args.path}/`))) throw new Error("It has files in it now, so it was left in place");
        disk.folders.delete(args.path); return;
      case "read_note":
        if (!disk.files.has(args.path)) throw new Error(`Missing ${args.path}`);
        return { body: disk.files.get(args.path) };
      default: throw new Error(`Unexpected ${command}`);
    }
  }),
}));

const snapshot: AssistantSnapshot = { scope: "folder:/notes", path: "inbox.md", title: "Inbox", content: "", document: "", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false };

beforeEach(() => {
  disk.files.clear(); disk.folders.clear();
  disk.files.set("inbox.md", "");
  disk.folders.add("Projects");
  store.target = { kind: "folder", path: "/notes" };
  store.refreshTree.mockReset();
  store.deleteEntry.mockReset().mockImplementation(async (path: string) => { disk.files.delete(path); return null; });
});

it("parses note and folder creation in answer order, hiding the blocks from the chat", () => {
  const text = [
    "Made a plan and an archive folder.",
    '<glade-create file="Projects/Plan.md">\n# Plan\n\n- [ ] Ship\n</glade-create>',
    '<glade-create folder="Archive" />',
    '<glade-move file="inbox.md" to="Archive" />',
    '<glade-create file="Empty.md" />',
  ].join("\n");
  const { display, actions } = parseEdits(text);
  expect(display).toBe("Made a plan and an archive folder.");
  expect(actions).toEqual([
    { kind: "create", target: "file", path: "Projects/Plan.md", content: "# Plan\n\n- [ ] Ship\n" },
    { kind: "create", target: "folder", path: "Archive", content: "" },
    { kind: "move", target: "file", from: "inbox.md", into: "Archive" },
    { kind: "create", target: "file", path: "Empty.md", content: "" },
  ]);
});

it("hides a note being created while its text still streams", () => {
  const { display, editing } = parseEdits('Writing it now.\n<glade-create file="Projects/Plan.md">\n# Plan\n\nhalf a');
  expect(display).toBe("Writing it now.");
  expect(editing).toBe("Projects/Plan.md");
});

it("accepts only paths inside the notes folder, and makes notes Markdown", () => {
  expect(creatablePath("Projects/Plan", "file")).toEqual({ path: "Projects/Plan.md" });
  expect(creatablePath("./Projects//Plan.mdx", "file")).toEqual({ path: "Projects/Plan.mdx" });
  expect(creatablePath("Archive/2027/", "folder")).toEqual({ path: "Archive/2027" });
  for (const bad of ["/etc/x.md", "../x.md", "a/../x.md", ".obsidian/x.md", "  ", "a/.hidden"]) expect(creatablePath(bad, "file")).toHaveProperty("error");
});

it("creates missing folders, then the note, without asking; Undo removes them and Redo brings them back", async () => {
  const approve = vi.fn();
  const changes = new TurnChanges([snapshot], vi.fn());
  let edits = await changes.finish('<glade-create file="Areas/Health/Sleep.md">\n# Sleep\n\nNotes.\n</glade-create>', true, approve);
  expect(approve).not.toHaveBeenCalled();
  expect(disk.files.get("Areas/Health/Sleep.md")).toBe("# Sleep\n\nNotes.\n");
  expect(edits.map((e) => [e.target, e.path, e.status])).toEqual([["folder", "Areas", "applied"], ["folder", "Areas/Health", "applied"], ["file", "Areas/Health/Sleep.md", "applied"]]);
  expect(edits[2].title).toBe("Sleep");
  expect(store.refreshTree).toHaveBeenCalled();

  edits = await toggleChanges(edits);
  expect(edits.every((e) => e.status === "undone")).toBe(true);
  expect(disk.files.has("Areas/Health/Sleep.md")).toBe(false);
  expect(disk.folders.has("Areas")).toBe(false);
  expect(store.deleteEntry).toHaveBeenCalledWith("Areas/Health/Sleep.md");

  edits = await toggleChanges(edits);
  expect(edits.every((e) => e.status === "applied")).toBe(true);
  expect(disk.files.get("Areas/Health/Sleep.md")).toBe("# Sleep\n\nNotes.\n");
});

it("never replaces an existing note or folder", async () => {
  disk.files.set("Projects/Plan.md", "mine");
  const edits = await new TurnChanges([snapshot], vi.fn()).finish('<glade-create file="Projects/Plan.md">\n# Plan\n</glade-create>\n<glade-create folder="Projects" />', true);
  expect(disk.files.get("Projects/Plan.md")).toBe("mine");
  expect(edits).toMatchObject([
    { kind: "create", status: "failed", error: expect.stringContaining("already exists") },
    { kind: "create", target: "folder", status: "failed", error: "it already exists" },
  ]);
});

it("leaves a created note that was edited since, and a folder that is no longer empty", async () => {
  const changes = new TurnChanges([snapshot], vi.fn());
  let edits = await changes.finish('<glade-create file="Ideas/List.md">\n# List\n</glade-create>', true);
  disk.files.set("Ideas/List.md", "# List\n\nmy own line\n");
  edits = await toggleChanges(edits);
  expect(disk.files.get("Ideas/List.md")).toBe("# List\n\nmy own line\n");
  expect(edits[1]).toMatchObject({ status: "applied", error: "changed since, so it was left as is" });
  expect(disk.folders.has("Ideas")).toBe(true);

  const folderOnly = await new TurnChanges([snapshot], vi.fn()).finish('<glade-create folder="Drafts" />', true);
  disk.files.set("Drafts/mine.md", "x");
  const undone = await toggleChanges(folderOnly);
  expect(undone[0]).toMatchObject({ status: "applied", error: expect.stringContaining("files in it") });
  expect(disk.files.has("Drafts/mine.md")).toBe(true);
});

it("refuses to create notes when a single file is open, not a folder", async () => {
  store.target = { kind: "file", path: "/elsewhere/a.md" };
  const edits = await new TurnChanges([snapshot], vi.fn()).finish('<glade-create file="New.md">\n# New\n</glade-create>', true);
  expect(edits[0]).toMatchObject({ status: "failed", error: "notes can only be created when a folder is open" });
  expect(disk.files.has("New.md")).toBe(false);
});
