// refreshTree must not call an open note deleted just because the sidebar tree leaves it out.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerEditor } from "@/lib/fileChanges";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { useStore } from "@/store";

const initial = useStore.getState();
const unregister: (() => void)[] = [];
const note = (path: string) => ({ id: path, path, title: path, body: "saved", preview: "", tags: [], created: null, updated: null });
// The sidebar tree: one visible note. Hidden and git-ignored notes are never listed in it.
const tree = [{ id: "visible.md", name: "visible", path: "visible.md", is_dir: false, children: [], modified: null }];

beforeEach(() => {
  useStore.setState(initial, true);
  invoke.mockReset().mockImplementation(async (cmd: string, args: { path: string }) => {
    if (cmd === "read_note") return note(args.path);
    if (cmd === "list_vault") return tree;
    if (cmd === "paths_exist") return (args as unknown as { paths: string[] }).paths.map((p) => p !== "gone.md");
    return [];
  });
});
afterEach(() => unregister.splice(0).forEach((remove) => remove()));

function mountCleanEditor(path: string) {
  const changes: string[] = [];
  unregister.push(registerEditor({
    path: () => path, content: () => "saved", unsaved: () => false, blocked: () => false,
    markSaved: () => () => {}, follow: () => {}, externalChange: (kind) => changes.push(kind),
  }));
  return changes;
}

it("does not call an open note deleted because the sidebar tree leaves its folder out", async () => {
  useStore.setState({ target: { kind: "folder", path: "/notes" }, noteCache: { ".drafts/idea.md": note(".drafts/idea.md") } });
  const changes = mountCleanEditor(".drafts/idea.md");
  // Any refresh: after an autosave, an outside change, polling.
  await useStore.getState().refreshTree();
  expect(changes).toEqual([]);
});

it("still reports an open note that really was deleted", async () => {
  useStore.setState({ target: { kind: "folder", path: "/notes" }, noteCache: { "gone.md": note("gone.md") } });
  const changes = mountCleanEditor("gone.md");
  await useStore.getState().refreshTree();
  expect(changes).toEqual(["removed"]);
});
