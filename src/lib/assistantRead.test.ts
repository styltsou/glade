import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ target: { kind: "folder", path: "/notes" } as { kind: string; path: string } }));
vi.mock("@/store", () => ({ useStore: { getState: () => state } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true), Channel: class {} }));

const { invoke } = await import("@tauri-apps/api/core");
const { answerRead, registerAssistantEditor } = await import("./assistant");

const editorFor = (path: string, content: string, scope = "folder:/notes") => registerAssistantEditor({
  snapshot: () => ({ scope, path, title: path, content, document: "", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false }),
  preview: () => {},
  applySource: () => true,
});

beforeEach(() => { vi.mocked(invoke).mockClear(); state.target = { kind: "folder", path: "/notes" }; });

it("answers a read with the open editor's unsaved body, found by its path in the folder", async () => {
  const unregister = editorFor("ideas/plan.md", "# Plan\n\nunsaved\n");
  await answerRead("r1", "/notes/ideas/plan.md");
  expect(invoke).toHaveBeenCalledWith("assistant_fs_reply", { request: "r1", content: "# Plan\n\nunsaved\n" });
  unregister();
});

it("lets the backend read from disk when the note isn't open, or is open in another folder's window", async () => {
  const unregister = editorFor("plan.md", "other folder", "folder:/elsewhere");
  await answerRead("r2", "/notes/plan.md");
  expect(invoke).toHaveBeenCalledWith("assistant_fs_reply", { request: "r2", content: null });
  unregister();
});
