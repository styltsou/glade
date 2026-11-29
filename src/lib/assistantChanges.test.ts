import { beforeEach, expect, it, vi } from "vitest";
import { TurnChanges, toggleChanges } from "./assistantChanges";
import { notifyNoteMove } from "./noteMoves";
import { relocatePath } from "./fileChanges";
import type { AssistantSnapshot } from "./assistant";

const files = vi.hoisted(() => new Map<string, string>());
const actions = vi.hoisted(() => ({ commitTitle: vi.fn(), renameFile: vi.fn(), renameFolder: vi.fn() }));
vi.mock("@/store", () => ({ useStore: { getState: () => actions } }));
vi.mock("./assistant", () => ({ assistantEditorFor: () => undefined }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: { path: string; content?: string }) => {
    if (!files.has(args.path)) throw new Error(`Missing ${args.path}`);
    if (command === "read_note") return { body: files.get(args.path) };
    if (command === "write_note") { files.set(args.path, args.content!); return; }
    throw new Error(`Unexpected ${command}`);
  }),
}));

const scope = "folder:/notes";
function snapshot(path: string, title = "Draft"): AssistantSnapshot {
  return { scope, path, title, content: files.get(path)!, document: "", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false };
}

function move(from: string, to: string, callback?: (to: string) => void): string | null {
  if (![...files.keys()].some((path) => path === from || path.startsWith(`${from}/`))) return `Missing ${from}`;
  for (const [path, source] of [...files]) {
    const next = relocatePath(path, from, to);
    if (next !== path) { files.delete(path); files.set(next, source); }
  }
  notifyNoteMove({ scope, from, to });
  callback?.(to);
  return null;
}

beforeEach(() => {
  files.clear();
  vi.resetAllMocks();
  actions.renameFile.mockImplementation(async (path, name, callback) => {
    const to = path.replace(/[^/]+$/, name + path.slice(path.lastIndexOf(".")));
    return move(path, to, callback);
  });
  actions.renameFolder.mockImplementation(async (path, name, callback) => move(path, path.replace(/[^/]+$/, name), callback));
  actions.commitTitle.mockImplementation(async (path, title, callback) => {
    const source = files.get(path)!;
    files.set(path, /^# /m.test(source) ? source.replace(/^# .*$/m, `# ${title}`) : `# ${title}\n\n${source}`);
    callback?.(path);
    return true;
  });
});

function edit(note: string, search: string, replacement: string): string {
  return `<glade-edit note="${note}">\n<<<<<<< SEARCH\n${search}\n=======\n${replacement}\n>>>>>>> REPLACE\n</glade-edit>`;
}

it("applies completed pairs once and ignores an unfinished replacement", async () => {
  files.set("draft.md", "one two");
  const changes = new TurnChanges([snapshot("draft.md")], vi.fn());
  const first = edit("Draft", "one", "ONE");
  changes.feed(first);
  changes.feed(first);
  const partial = first + '\n<glade-edit note="Draft">\n<<<<<<< SEARCH\ntwo\n=======\nTW';
  changes.feed(partial);
  const edits = await changes.finish(partial, false);
  expect(files.get("draft.md")).toBe("ONE two");
  expect(edits).toMatchObject([{ changes: 1, before: "one two", after: "ONE two" }]);
  await toggleChanges(edits);
  expect(files.get("draft.md")).toBe("one two");
});

it.each([true, false])("undoes and redoes folder, file, title and text changes with folder first = %s", async (folderFirst) => {
  files.set("old/draft.mdx", "# Draft\n\nold body\n");
  const changes = new TurnChanges([snapshot("old/draft.mdx")], vi.fn());
  const folder = '<glade-rename folder="old" name="new" />';
  const renames = '<glade-rename file="old/draft.mdx" name="renamed" />\n<glade-rename note="Draft" title="New title" />';
  let edits = await changes.finish(edit("Draft", "old body", "new body") + (folderFirst ? folder + renames : renames + folder), true);
  expect(files.get("new/renamed.mdx")).toBe("# New title\n\nnew body\n");
  expect(edits.every((entry) => entry.path === "new/renamed.mdx" || entry.target === "folder")).toBe(true);
  edits = await toggleChanges(edits);
  expect(files.get("old/draft.mdx")).toBe("# Draft\n\nold body\n");
  expect(edits.every((entry) => entry.status === "undone")).toBe(true);
  edits = await toggleChanges(edits);
  expect(files.get("new/renamed.mdx")).toBe("# New title\n\nnew body\n");
  expect(edits.every((entry) => entry.status === "applied")).toBe(true);
});

it("restores a formatted heading exactly and leaves later title edits alone", async () => {
  files.set("draft.md", "# *Draft*\n\nbody\n");
  const changes = new TurnChanges([snapshot("draft.md")], vi.fn());
  let edits = await changes.finish('<glade-rename note="Draft" title="New title" />', true);
  edits = await toggleChanges(edits);
  expect(files.get("draft.md")).toBe("# *Draft*\n\nbody\n");
  edits = await toggleChanges(edits);
  files.set("draft.md", "# Typed title\n\nbody\n");
  const skipped = await toggleChanges(edits);
  expect(files.get("draft.md")).toContain("Typed title");
  expect(skipped[0]).toMatchObject({ status: "applied", error: "changed since, so it was left as is" });
});

it("removes an inserted heading when undoing a title on a note with no heading", async () => {
  files.set("draft.md", "body only\n");
  const changes = new TurnChanges([snapshot("draft.md")], vi.fn());
  const edits = await changes.finish('<glade-rename note="Draft" title="A heading" />', true);
  await toggleChanges(edits);
  expect(files.get("draft.md")).toBe("body only\n");
});

it("tracks the automatic file rename when an untitled note receives a title", async () => {
  files.set("untitled.md", "body\n");
  actions.commitTitle.mockImplementationOnce(async (path, title, callback) => {
    files.set(path, `# ${title}\n\n${files.get(path)}`);
    move(path, "named.md", callback);
    return true;
  });
  const changes = new TurnChanges([snapshot("untitled.md", "Untitled")], vi.fn());
  let edits = await changes.finish('<glade-rename note="Untitled" title="Named" />', true);
  expect(edits.map((entry) => entry.target)).toEqual(["title", "file"]);
  edits = await toggleChanges(edits);
  expect(files.get("untitled.md")).toBe("body\n");
  await toggleChanges(edits);
  expect(files.get("named.md")).toBe("# Named\n\nbody\n");
});

it("keeps user typing between streamed pairs when Undo is used", async () => {
  files.set("draft.md", "one two");
  const emit = vi.fn();
  const changes = new TurnChanges([snapshot("draft.md")], emit);
  const first = edit("Draft", "one", "ONE");
  changes.feed(first);
  await vi.waitFor(() => expect(files.get("draft.md")).toBe("ONE two"));
  files.set("draft.md", "ONE two typed");
  const edits = await changes.finish(first + edit("Draft", "two", "TWO"), true);
  expect(files.get("draft.md")).toBe("ONE TWO typed");
  await toggleChanges(edits);
  expect(files.get("draft.md")).toBe("ONE two typed");
});

it("does not change notes or folders that were not attached", async () => {
  files.set("old/draft.md", "body");
  files.set("other/secret.md", "secret");
  const changes = new TurnChanges([snapshot("old/draft.md")], vi.fn());
  const edits = await changes.finish(edit("other/secret.md", "secret", "changed") + '<glade-rename folder="other" name="new" />', true);
  expect(edits.every((entry) => entry.status === "failed")).toBe(true);
  expect(files.get("other/secret.md")).toBe("secret");
  expect(actions.renameFolder).not.toHaveBeenCalled();
});

it("does not apply queued changes after the chat was left", async () => {
  files.set("draft.md", "body");
  const changes = new TurnChanges([snapshot("draft.md")], vi.fn(), () => false);
  await changes.finish(edit("Draft", "body", "changed") + '<glade-rename file="draft.md" name="new" />', true);
  expect(files.get("draft.md")).toBe("body");
  expect(actions.renameFile).not.toHaveBeenCalled();
});

it("leaves dependent text edits alone when a rename cannot be undone", async () => {
  files.set("old/draft.md", "old body");
  const changes = new TurnChanges([snapshot("old/draft.md")], vi.fn());
  const edits = await changes.finish(edit("Draft", "old body", "new body") + '<glade-rename folder="old" name="new" />', true);
  actions.renameFolder.mockResolvedValueOnce("The old folder name is occupied");
  const undone = await toggleChanges(edits);
  expect(files.get("new/draft.md")).toBe("new body");
  expect(undone[1].error).toBe("The old folder name is occupied");
  expect(undone[0].status).toBe("applied");
});
