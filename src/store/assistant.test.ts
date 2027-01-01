import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanTitle, fitAssistantWidth, instructionsFor, isRealTitle, maxAssistantWidth, mergeTool, useAssistant, type Conversation } from "./assistant";
import { assistantEditorFor, runAssistant, type AssistantEditor, type AssistantSnapshot } from "@/lib/assistant";
import { notifyNoteMove } from "@/lib/noteMoves";
import { flushOpenEditors } from "@/lib/fileChanges";
import { invoke } from "@tauri-apps/api/core";
import type { CheckpointSummary } from "@/lib/checkpoints";

// The app's rename actions, as the chat calls them.
const store = vi.hoisted(() => ({
  target: null as null | { kind: string; path: string },
  saveNote: async () => {},
  commitTitle: vi.fn(async (_path: string, _title: string, _onRenamed?: (to: string) => void) => true),
  renameFile: vi.fn(async (_path: string, name: string, onRenamed?: (to: string) => void) => { onRenamed?.(`${name}.md`); return null; }),
  renameFolder: vi.fn(async () => null),
  moveEntry: vi.fn(async (_from: string, _to: string, _updateLinks?: boolean) => null as string | null),
  deleteEntry: vi.fn(async (_path: string) => null as string | null),
  refreshTree: vi.fn(async () => {}),
  openNote: vi.fn(),
}));
vi.mock("@/store", () => ({ useStore: { getState: () => store } }));

// What the checkpoint commands answer in these tests.
const checkpoints = vi.hoisted(() => ({
  summary: { changed: [], created: [], deleted: [], moved: [], yours: [] } as CheckpointSummary,
  outcome: { restored: [] as string[], skipped: [] as [string, string][] },
  noteOutcome: { restored: true, reason: null as string | null },
}));
// Saved chats live in Glade's app data; here, in memory.
const saved = vi.hoisted(() => new Map<string, Conversation & { scope: string; title: string; updated: number }>());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: Record<string, never>) => {
    const chats = () => [...saved.values()];
    switch (command) {
      case "assistant_chat_save": { const chat = args.chat as unknown as Conversation & { scope: string; title: string; updated: number }; saved.set(chat.id, chat); return null; }
      case "assistant_chats_list": return chats().filter((c) => c.scope === args.scope).sort((a, b) => b.updated - a.updated).map(({ id, scope, title, updated }) => ({ id, scope, title, updated }));
      case "assistant_chat_load": { const chat = saved.get(args.id); if (!chat) throw new Error("This chat no longer exists"); return chat; }
      case "assistant_chat_delete": saved.delete(args.id); return null;
      case "assistant_chats_clear": saved.clear(); return null;
      case "read_note": return { body: assistantEditorFor(args.path)?.snapshot()?.content ?? "" };
      case "restore_entry": return null;
      case "assistant_permission": return true;
      case "assistant_fs_reply": return true;
      case "checkpoint_create": return "cp1";
      case "checkpoint_finish": return checkpoints.summary;
      case "checkpoint_restore": return checkpoints.outcome;
      case "checkpoint_restore_note": return checkpoints.noteOutcome;
      default: throw new Error(`Unexpected command ${command}`);
    }
  }),
}));
// Open notes are saved before each turn; here, just recorded.
vi.mock("@/lib/fileChanges", async (original) => ({ ...await original<typeof import("@/lib/fileChanges")>(), flushOpenEditors: vi.fn(async () => {}) }));
vi.mock("@/lib/assistant", async (original) => ({
  ...await original<typeof import("@/lib/assistant")>(),
  // Title requests get no answer by default, so chats keep their first-message title.
  runAssistant: vi.fn(async (_id, _prompt, emit, options) => { if (!options?.conversation?.startsWith("title-")) emit({ kind: "text", text: "A response" }); return { stopReason: "end_turn" }; }),
  stopAssistant: vi.fn(async () => {}),
  forgetConversation: vi.fn(async () => {}),
  assistantEditorFor: vi.fn(() => undefined),
}));

beforeEach(() => {
  localStorage.clear(); saved.clear(); useAssistant.setState({ chats: {}, history: {}, runs: {}, agent: null, optionDefaults: {} }); vi.mocked(runAssistant).mockClear();
  store.moveEntry.mockReset().mockResolvedValue(null);
  store.deleteEntry.mockReset().mockResolvedValue(null);
  store.commitTitle.mockReset().mockImplementation(async (path, title) => {
    const editor = assistantEditorFor(path);
    const source = editor?.snapshot()?.content ?? "";
    editor?.applySource(source.replace(/^# .*$/m, `# ${title}`));
    return true;
  });
  store.renameFile.mockReset().mockImplementation(async (path, name, onRenamed) => {
    const to = `${name}.md`;
    notifyNoteMove({ scope: "notes", from: path, to });
    onRenamed?.(to);
    return null;
  });
});

/** The chat turns sent, leaving out title requests. */
const chatCalls = () => vi.mocked(runAssistant).mock.calls.filter((call) => !call[3]?.conversation?.startsWith("title-"));

describe("queued follow-ups", () => {
  afterEach(() => {
    vi.mocked(runAssistant).mockImplementation(async (_id, _prompt, emit, options) => {
      if (!options?.conversation?.startsWith("title-")) emit({ kind: "text", text: "A response" });
      return { stopReason: "end_turn" };
    });
  });
  it("sends queued messages in order after the active turn completes", async () => {
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementation(async (_id, _prompt, _emit, options) => {
      if (options?.conversation?.startsWith("title-")) return { stopReason: "end_turn" };
      if (chatCalls().length === 1) return new Promise((resolve) => { finish = resolve; });
      return { stopReason: "end_turn" };
    });
    const first = useAssistant.getState().send("notes", "First", []);
    await vi.waitFor(() => expect(finish).toBeDefined());
    const chat = useAssistant.getState().chats.notes;
    expect(useAssistant.getState().queueFollowup("notes", chat.id, "Second", [], [], [])).toBe(true);
    expect(useAssistant.getState().queueFollowup("notes", chat.id, "Third", [], [], [])).toBe(true);
    expect(chatCalls()).toHaveLength(1);
    finish({ stopReason: "end_turn" });
    await first;
    await vi.waitFor(() => expect(chatCalls()).toHaveLength(3));
    expect(useAssistant.getState().chats.notes.messages.filter((m) => m.role === "user").map((m) => m.text)).toEqual(["First", "Second", "Third"]);
    expect(useAssistant.getState().chats.notes.queue).toEqual([]);
  });

  it("keeps queued work paused after Stop, and lets it be edited or removed", async () => {
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementation(async (_id, _prompt, _emit, options) => {
      if (options?.conversation?.startsWith("title-")) return { stopReason: "end_turn" };
      return new Promise((resolve) => { finish = resolve; });
    });
    const first = useAssistant.getState().send("notes", "First", []);
    await vi.waitFor(() => expect(finish).toBeDefined());
    const chat = useAssistant.getState().chats.notes;
    await useAssistant.getState().stop("notes");
    expect(useAssistant.getState().queueFollowup("notes", chat.id, "Original", [], [], [])).toBe(true);
    const item = useAssistant.getState().chats.notes.queue![0];
    useAssistant.getState().editQueued("notes", item.id, "Revised");
    finish({ stopReason: "end_turn" });
    await first;
    expect(chatCalls()).toHaveLength(1);
    expect(useAssistant.getState().chats.notes).toMatchObject({ queuePaused: true, queue: [{ text: "Revised" }] });
    useAssistant.getState().removeQueued("notes", item.id);
    expect(useAssistant.getState().chats.notes.queue).toEqual([]);
  });

  it("does not send an old chat's queued message after switching chats", async () => {
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementation(async (_id, _prompt, _emit, options) => {
      if (options?.conversation?.startsWith("title-")) return { stopReason: "end_turn" };
      return new Promise((resolve) => { finish = resolve; });
    });
    const first = useAssistant.getState().send("notes", "First", []);
    await vi.waitFor(() => expect(finish).toBeDefined());
    const old = useAssistant.getState().chats.notes;
    useAssistant.getState().queueFollowup("notes", old.id, "Do not send yet", [], [], []);
    useAssistant.getState().newChat("notes");
    finish({ stopReason: "end_turn" });
    await first;
    expect(chatCalls()).toHaveLength(1);
    await vi.waitFor(() => expect(saved.get(old.id)?.queuePaused).toBe(true));
    expect(saved.get(old.id)?.queue?.[0].text).toBe("Do not send yet");
  });

  it("pauses after an error and resumes only when requested", async () => {
    let fail!: (cause: Error) => void;
    vi.mocked(runAssistant).mockImplementation(async (_id, _prompt, _emit, options) => {
      if (options?.conversation?.startsWith("title-")) return { stopReason: "end_turn" };
      if (chatCalls().length === 1) return new Promise((_resolve, reject) => { fail = reject; });
      return { stopReason: "end_turn" };
    });
    const first = useAssistant.getState().send("notes", "First", []);
    await vi.waitFor(() => expect(fail).toBeDefined());
    const chat = useAssistant.getState().chats.notes;
    useAssistant.getState().queueFollowup("notes", chat.id, "Follow up", [], [], []);
    fail(new Error("agent failed"));
    await first;
    expect(chatCalls()).toHaveLength(1);
    expect(useAssistant.getState().chats.notes.queuePaused).toBe(true);
    useAssistant.getState().resumeQueue("notes");
    await vi.waitFor(() => expect(chatCalls()).toHaveLength(2));
    expect(useAssistant.getState().chats.notes.messages.filter((m) => m.role === "user").map((m) => m.text)).toEqual(["First", "Follow up"]);
  });

  it("updates queued note paths when a note is moved", async () => {
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementation(async (_id, _prompt, _emit, options) => {
      if (options?.conversation?.startsWith("title-")) return { stopReason: "end_turn" };
      return new Promise((resolve) => { finish = resolve; });
    });
    const first = useAssistant.getState().send("notes", "First", []);
    await vi.waitFor(() => expect(finish).toBeDefined());
    const chat = useAssistant.getState().chats.notes;
    const note: AssistantSnapshot = { scope: "notes", path: "draft.md", title: "Draft", content: "Text", document: "", from: 0, to: 0, selected: "", editable: false, raw: false, blocked: false };
    useAssistant.getState().queueFollowup("notes", chat.id, "Follow up", [note], ["Draft"], [{ path: "draft.md", title: "Draft" }]);
    useAssistant.getState().pauseQueue("notes");
    notifyNoteMove({ scope: "notes", from: "draft.md", to: "renamed.md" });
    expect(useAssistant.getState().chats.notes.queue?.[0].context[0].path).toBe("renamed.md");
    expect(useAssistant.getState().chats.notes.queue?.[0].references[0].path).toBe("renamed.md");
    finish({ stopReason: "end_turn" });
    await first;
  });
});

it("saves choices with a chat while keeping a per-agent default for new chats", async () => {
  useAssistant.getState().setAgent("codex");
  useAssistant.getState().setChatOptions("notes", "codex", { model: "luna", effort: "medium" });
  await useAssistant.getState().send("notes", "Hello", []);
  const first = useAssistant.getState().chats.notes.id;
  await vi.waitFor(() => expect(saved.get(first)?.agentOptions?.codex).toEqual({ model: "luna", effort: "medium" }));
  useAssistant.getState().newChat("notes");
  await useAssistant.getState().send("notes", "Another", []);
  expect(useAssistant.getState().chats.notes.agentOptions?.codex).toEqual({ model: "luna", effort: "medium" });
  useAssistant.getState().setChatOptions("notes", "codex", { model: "other", effort: "low" });
  expect(JSON.parse(localStorage.getItem("glade-assistant-v1")!).state.optionDefaults.codex.model).toBe("other");
  await useAssistant.getState().openChat("notes", first);
  expect(useAssistant.getState().chats.notes.agentOptions?.codex.model).toBe("luna");
  expect(useAssistant.getState().optionDefaults.codex.model).toBe("other");
});

it("retains the original unsaved note snapshot in later turns after its chip is removed", async () => {
  const snapshot: AssistantSnapshot = { scope: "notes", path: "draft.md", title: "Draft", content: "Unsaved note text", document: "{}", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false };
  await useAssistant.getState().send("notes", "Summarize this", [snapshot]);
  snapshot.content = "Changed later";
  await useAssistant.getState().send("notes", "What did it say?", []);
  const prompt = chatCalls()[1][1];
  const sent = JSON.parse(prompt.slice(prompt.indexOf("{")));
  expect(sent.conversation[0].attachedNotes[0].content).toBe("Unsaved note text");
  expect(sent.conversation[2].attachedNotes).toEqual([]);
});

it("does not append late chunks or completion into a new chat", async () => {
  let emit: Parameters<typeof runAssistant>[2] | undefined;
  let finish!: (value: { stopReason: string }) => void;
  vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
  const pending = useAssistant.getState().send("notes", "First request", []);
  await vi.waitFor(() => expect(emit).toBeDefined());
  useAssistant.getState().newChat("notes");
  emit!({ kind: "text", text: "Late old answer" });
  finish({ stopReason: "end_turn" });
  await pending;
  expect(useAssistant.getState().chats.notes.messages).toEqual([]);
  expect(useAssistant.getState().runs.notes).toBeUndefined();
});

/** An open note the assistant can edit: its source, and whether it currently accepts edits. */
function openNote(source: string) {
  const note = { source, accepts: true };
  const editor: AssistantEditor = {
    snapshot: () => ({ scope: "notes", path: "groceries.md", title: "Groceries", content: note.source, document: "{}", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false }),
    preview: () => {},
    applySource: (next) => { if (!note.accepts) return false; note.source = next; return true; },
  };
  vi.mocked(assistantEditorFor).mockImplementation((path) => (path === "groceries.md" ? editor : undefined));
  return { note, snapshot: editor.snapshot()! };
}

const removeChecked = 'Removed the checked items.\n\n<glade-edit note="Groceries">\n<<<<<<< SEARCH\n- [x] Milk\n=======\n>>>>>>> REPLACE\n</glade-edit>';

it("leaves <glade-*> blocks in new answers alone: agents change files with their own tools", async () => {
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "text", text: removeChecked }); return { stopReason: "end_turn" }; });
  await useAssistant.getState().send("notes", "Delete the checked items", [snapshot]);
  expect(note.source).toBe("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  expect(useAssistant.getState().chats.notes.messages[1].edits).toBeUndefined();
  // The follow-up for a warm session carries only the new message.
  expect(JSON.parse(chatCalls()[0][3]!.next!).newMessage.content).toBe("Delete the checked items");
});

it("still undoes and redoes changes recorded in chats from before, never over later work", async () => {
  const { note } = openNote("# Groceries\n\n- [ ] Bread\n");
  useAssistant.setState({ chats: { notes: { id: "earlier", messages: [
    { id: "q", role: "user", text: "Delete the checked items" },
    { id: "a", role: "assistant", text: removeChecked, state: "complete", edits: [{ path: "groceries.md", title: "Groceries", changes: 1, status: "applied", before: "# Groceries\n\n- [x] Milk\n- [ ] Bread\n", after: "# Groceries\n\n- [ ] Bread\n" }] },
  ] } } });
  await useAssistant.getState().toggleEdits("notes", "a");
  expect(note.source).toBe("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  await useAssistant.getState().toggleEdits("notes", "a");
  expect(note.source).toBe("# Groceries\n\n- [ ] Bread\n");
  note.source += "- [ ] Typed after the edit\n";
  await useAssistant.getState().toggleEdits("notes", "a");
  expect(note.source).toContain("Typed after the edit");
  expect(useAssistant.getState().chats.notes.messages[1].edits?.[0]).toMatchObject({ status: "applied", error: "changed since, so it was left as is" });
});

it("saves open notes before the agent runs, so it reads what the user sees", async () => {
  vi.mocked(flushOpenEditors).mockClear();
  await useAssistant.getState().send("notes", "Tidy the folder", []);
  expect(vi.mocked(flushOpenEditors).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(runAssistant).mock.invocationCallOrder[0]);
});

it("supports related notes in a single-file window without claiming turn-wide Undo", async () => {
  expect(instructionsFor({ kind: "folder", path: "/notes" })).toContain("Your working directory is the user's notes folder");
  expect(instructionsFor({ kind: "folder", path: "/notes" })).toContain("only access files outside it when the user explicitly asks");
  expect(instructionsFor({ kind: "folder", path: "/notes" })).toContain("An explicit request to read or change a named outside file is such a request");
  expect(instructionsFor({ kind: "folder", path: "/notes" })).toContain("even when no notes are attached");
  expect(instructionsFor({ kind: "file", path: "/elsewhere/todo.md" })).toContain("A single file is open, not a folder: /elsewhere/todo.md");
  expect(instructionsFor({ kind: "file", path: "/elsewhere/todo.md" })).toContain("find and read related notes when the user asks");
  expect(instructionsFor({ kind: "file", path: "/elsewhere/todo.md" })).toContain("may change other files when requested and permitted");
  expect(instructionsFor({ kind: "file", path: "/elsewhere/todo.md" })).toContain("no folder checkpoint or turn-wide Undo");
  store.target = { kind: "folder", path: "/notes" };
  await useAssistant.getState().send("notes", "Find my plans", []);
  store.target = null;
  expect(chatCalls()[0][1]).toContain("Use your own tools");
  expect(chatCalls()[0][1]).toContain("Prefer your file tools");
  expect(chatCalls()[0][1]).not.toContain("<glade-edit");
});

it("saves each chat with a title, and keeps it in history after New chat", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  await useAssistant.getState().send("notes", "Plan the launch week\nwith details", []);
  await vi.waitFor(() => expect([...saved.values()][0]?.messages.map((m) => m.text)).toEqual(["Plan the launch week\nwith details", "A response"]));
  const first = [...saved.values()][0];
  expect(first).toMatchObject({ scope: "notes", title: "Plan the launch week" });

  useAssistant.getState().newChat("notes");
  clock.mockReturnValue(2000);
  expect(useAssistant.getState().chats.notes.messages).toEqual([]);
  await useAssistant.getState().send("notes", "Second chat", []);
  await vi.waitFor(() => expect(useAssistant.getState().history.notes?.map((c) => c.title)).toEqual(["Second chat", "Plan the launch week"]));

  // Opening an older chat brings its messages back.
  await useAssistant.getState().openChat("notes", first.id);
  expect(useAssistant.getState().chats.notes.messages[0].text).toBe("Plan the launch week\nwith details");
  clock.mockRestore();
});

it("updates attached references and saved history after a folder rename without touching another root", async () => {
  const snapshot: AssistantSnapshot = { scope: "notes", path: "old/draft.md", title: "Draft", content: "Original", document: "", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false };
  await useAssistant.getState().send("notes", "First", [snapshot]);
  const first = useAssistant.getState().chats.notes.id;
  useAssistant.getState().newChat("notes");
  await useAssistant.getState().send("notes", "Second", [snapshot]);
  const second = useAssistant.getState().chats.notes.id;
  saved.set("other-root", { id: "other-root", scope: "elsewhere", title: "Other", updated: 1, messages: [{ id: "other", role: "user", text: "Other", snapshots: [{ note: "Draft", path: "old/draft.md", content: "Other", selectedPassage: "" }] }] });
  notifyNoteMove({ scope: "notes", from: "old", to: "new" });
  await vi.waitFor(() => {
    for (const id of [first, second]) {
      expect(saved.get(id)?.messages[0].snapshots?.[0].path).toBe("new/draft.md");
      expect(saved.get(id)?.messages[0].references?.[0].path).toBe("new/draft.md");
    }
  });
  expect(saved.get("other-root")?.messages[0].snapshots?.[0].path).toBe("old/draft.md");
  expect(useAssistant.getState().chats.notes.messages[0].snapshots?.[0].content).toBe("Original");
  await useAssistant.getState().openChat("notes", first);
  expect(useAssistant.getState().chats.notes.messages[0].references?.[0].path).toBe("new/draft.md");
});

it("keeps a running chat and its history with a renamed loose file", async () => {
  const oldScope = "file:/notes/draft.md";
  const newScope = "file:/notes/renamed.md";
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => {
    emit({ kind: "text", text: "Before rename. " });
    notifyNoteMove({ scope: oldScope, from: "/notes/draft.md", to: "/notes/renamed.md" });
    emit({ kind: "text", text: "After rename." });
    return { stopReason: "end_turn" };
  });
  await useAssistant.getState().send(oldScope, "Rename", []);
  expect(useAssistant.getState().chats[oldScope]).toBeUndefined();
  expect(useAssistant.getState().chats[newScope].messages[1]).toMatchObject({ text: "Before rename. After rename.", state: "complete" });
  expect(useAssistant.getState().runs[newScope]).toBeUndefined();
  await vi.waitFor(() => expect([...saved.values()][0]?.scope).toBe(newScope));
});

it("updates an archived chat even when its first save is still pending during a rename", async () => {
  const base = vi.mocked(invoke).getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let waiting = true;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "assistant_chat_save" && waiting) { waiting = false; await gate; }
    return base(command, args);
  });
  try {
    const snapshot: AssistantSnapshot = { scope: "notes", path: "old/draft.md", title: "Draft", content: "Body", document: "", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false };
    await useAssistant.getState().send("notes", "First", [snapshot]);
    const id = useAssistant.getState().chats.notes.id;
    useAssistant.getState().newChat("notes");
    notifyNoteMove({ scope: "notes", from: "old", to: "new" });
    release();
    await vi.waitFor(() => expect(saved.get(id)?.messages[0].references?.[0].path).toBe("new/draft.md"));
  } finally {
    release();
    vi.mocked(invoke).mockImplementation(base);
  }
});

it("reopens a folder's most recent chat", async () => {
  saved.set("old", { id: "old", scope: "notes", title: "Older", updated: 1, messages: [{ id: "1", role: "user", text: "Older" }] });
  saved.set("new", { id: "new", scope: "notes", title: "Newer", updated: 2, messages: [{ id: "2", role: "user", text: "Newer" }] });
  await useAssistant.getState().loadScope("notes");
  expect(useAssistant.getState().chats.notes.id).toBe("new");
  expect(useAssistant.getState().history.notes?.map((c) => c.id)).toEqual(["new", "old"]);
});

it("deletes a chat, and starts a fresh one when it was open", async () => {
  await useAssistant.getState().send("notes", "Delete me", []);
  await vi.waitFor(() => expect(saved.size).toBe(1));
  const id = useAssistant.getState().chats.notes.id;
  await useAssistant.getState().deleteChat("notes", id);
  expect(saved.size).toBe(0);
  expect(useAssistant.getState().chats.notes.id).not.toBe(id);
  expect(useAssistant.getState().chats.notes.messages).toEqual([]);
  expect(useAssistant.getState().history.notes).toEqual([]);
});

it("clears every chat in every folder", async () => {
  await useAssistant.getState().send("notes", "One", []);
  await useAssistant.getState().send("other", "Two", []);
  await vi.waitFor(() => expect(saved.size).toBe(2));
  await useAssistant.getState().clearChats();
  expect(saved.size).toBe(0);
  expect(useAssistant.getState().chats).toEqual({});
});

it("moves chats out of window storage once, keeping only the panel there", async () => {
  const migrate = useAssistant.persist.getOptions().migrate!;
  const kept = await migrate({ open: true, width: 420, chats: { notes: { id: "legacy", messages: [{ id: "1", role: "user", text: "From before" }] } } }, 0);
  expect(kept).toEqual({ open: true, width: 420 });
  await vi.waitFor(() => expect(saved.get("legacy")).toMatchObject({ scope: "notes", title: "From before" }));
});

it("fits chat to half the space outside the sidebar while preserving editor room", () => {
  expect(maxAssistantWidth(2560)).toBe(1280);
  expect(maxAssistantWidth(1440)).toBe(720);
  expect(maxAssistantWidth(1440, 260)).toBe(590);
  expect(maxAssistantWidth(1100, 260)).toBe(360);
  expect(maxAssistantWidth(700, 260)).toBe(340);
  expect(fitAssistantWidth(900, 1440, 260)).toBe(590);
  expect(fitAssistantWidth(900, 2560)).toBe(900);
  expect(fitAssistantWidth(200, 2560)).toBe(340);
});

it("keeps the chosen panel layout in persisted settings", () => {
  useAssistant.getState().setLayout("chat-left");
  const saved = useAssistant.persist.getOptions().partialize!(useAssistant.getState());
  expect(saved).toMatchObject({ layout: "chat-left" });
  useAssistant.getState().setLayout("chat-right");
});

it("tidies generated titles", () => {
  expect(cleanTitle('"Meeting Notes Tips."')).toBe("Meeting Notes Tips");
  expect(cleanTitle("Title: **Launch week plan**\nsomething else")).toBe("Launch week plan");
  expect(cleanTitle("# Groceries cleanup")).toBe("Groceries cleanup");
});

it("ignores an agent title that only echoes the prompt", () => {
  const sent = ["You are Glade's writing assistant, working in…", "Give me three tips"];
  expect(isRealTitle("You are Glade's writing assistant…", sent)).toBe(false);
  expect(isRealTitle("Give me three tips", sent)).toBe(false);
  expect(isRealTitle("Meeting notes tips", sent)).toBe(true);
});

it("names a new chat after its first answer, in a session of its own", async () => {
  vi.mocked(runAssistant)
    .mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "title", text: "Plan the launch week" }); emit({ kind: "text", text: "Here is a plan." }); return { stopReason: "end_turn" }; })
    .mockImplementationOnce(async (_id, prompt, emit, options) => {
      expect(options?.conversation).toMatch(/^title-/);
      expect(prompt).toContain("Plan the launch week");
      emit({ kind: "text", text: '"Launch Week Plan."' });
      return { stopReason: "end_turn" };
    });
  await useAssistant.getState().send("notes", "Plan the launch week", []);
  // The echoed agent title is ignored; the generated one names the chat.
  await vi.waitFor(() => expect(useAssistant.getState().chats.notes.title).toBe("Launch Week Plan"));
  await vi.waitFor(() => expect([...saved.values()][0]?.title).toBe("Launch Week Plan"));
});

describe("the agent's permission requests", () => {
  const card = (id: string, title: string) => JSON.stringify({ id, title, kind: "execute", detail: "rm old.md", locations: ["old.md"], options: [
    { id: "yes", name: "Allow", kind: "allow_once" }, { id: "always", name: "Always Allow", kind: "allow_always" }, { id: "no", name: "Reject", kind: "reject_once" },
  ] });

  it("shows each request, sends the user's choice back, and declines what is still open on Stop", async () => {
    let emit: Parameters<typeof runAssistant>[2] | undefined;
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
    const sending = useAssistant.getState().send("notes", "Delete old.md", []);
    await vi.waitFor(() => expect(emit).toBeDefined());
    const answerId = () => useAssistant.getState().chats.notes.messages[1].id;

    emit!({ kind: "permission", text: card("r1", "Delete old.md") });
    expect(useAssistant.getState().chats.notes.messages[1].permissions).toMatchObject([{ id: "r1", title: "Delete old.md", detail: "rm old.md" }]);
    expect(useAssistant.getState().runs.notes?.activity).toBe("Waiting for your approval…");
    useAssistant.getState().answerPermission("notes", answerId(), "r1", "yes");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("assistant_permission", { request: "r1", option: "yes" });
    expect(useAssistant.getState().chats.notes.messages[1].permissions?.[0].answer).toEqual({ name: "Allow", allowed: true });
    expect(useAssistant.getState().runs.notes?.activity).toBe("Working…");

    emit!({ kind: "permission", text: card("r2", "Run git push") });
    await useAssistant.getState().stop("notes");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("assistant_permission", { request: "r2", option: null });
    expect(useAssistant.getState().chats.notes.messages[1].permissions?.[1].answer).toEqual({ name: "Declined", allowed: false });
    finish({ stopReason: "cancelled" });
    await sending;
  });

  it("counts a request still open when the answer ends as declined", async () => {
    vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "permission", text: card("r3", "Fetch a page") }); return { stopReason: "end_turn" }; });
    await useAssistant.getState().send("notes", "Look it up", []);
    expect(useAssistant.getState().chats.notes.messages[1].permissions?.[0].answer).toEqual({ name: "Declined", allowed: false });
  });

  it("answers the agent's reads through Glade, even from a chat that was left", async () => {
    let emit: Parameters<typeof runAssistant>[2] | undefined;
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
    const sending = useAssistant.getState().send("notes", "Read the plan", []);
    await vi.waitFor(() => expect(emit).toBeDefined());
    useAssistant.getState().newChat("notes");
    emit!({ kind: "fs_read", text: JSON.stringify({ id: "f1", path: "/notes/plan.md" }) });
    await vi.waitFor(() => expect(vi.mocked(invoke)).toHaveBeenCalledWith("assistant_fs_reply", { request: "f1", content: null }));
    finish({ stopReason: "end_turn" });
    await sending;
  });

  it("tells the agent no when its chat was left", async () => {
    let emit: Parameters<typeof runAssistant>[2] | undefined;
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
    const sending = useAssistant.getState().send("notes", "Delete old.md", []);
    await vi.waitFor(() => expect(emit).toBeDefined());
    useAssistant.getState().newChat("notes");
    emit!({ kind: "permission", text: card("r4", "Delete old.md") });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("assistant_permission", { request: "r4", option: null });
    finish({ stopReason: "end_turn" });
    await sending;
  });
});

describe("the agent's tool calls", () => {
  it("merges updates by id, keeping where each call started in the text", () => {
    let tools = mergeTool(undefined, { id: "t1", title: "Edit Plan.md", kind: "edit", status: "pending" }, 12);
    tools = mergeTool(tools, { id: "t2", title: "Run ls", kind: "execute", status: "in_progress" }, 30);
    tools = mergeTool(tools, { id: "t1", status: "completed", diffs: [{ path: "/notes/Plan.md", old: "a", new: "b" }] }, 99);
    expect(tools).toEqual([
      { id: "t1", title: "Edit Plan.md", kind: "edit", status: "completed", diffs: [{ path: "/notes/Plan.md", old: "a", new: "b" }], at: 12 },
      { id: "t2", title: "Run ls", kind: "execute", status: "in_progress", at: 30 },
    ]);
  });

  it("records calls in the answer and shows the running one in the status line", async () => {
    let emit: Parameters<typeof runAssistant>[2] | undefined;
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
    const sending = useAssistant.getState().send("notes", "Tidy Plan.md", []);
    await vi.waitFor(() => expect(emit).toBeDefined());
    emit!({ kind: "text", text: "Tidying it. " });
    emit!({ kind: "tool", text: JSON.stringify({ id: "t1", title: "sed -i s/a/b/ Plan.md", kind: "edit", status: "in_progress", locations: ["/notes/Plan.md"] }) });
    // Plain words, never the command.
    expect(useAssistant.getState().runs.notes?.activity).toBe("Editing Plan.md…");
    emit!({ kind: "tool", text: JSON.stringify({ id: "t1", status: "completed" }) });
    expect(useAssistant.getState().runs.notes?.activity).toBe("Working…");
    emit!({ kind: "text", text: "Done." });
    expect(useAssistant.getState().runs.notes?.activity).toBe("Writing a response…");
    finish({ stopReason: "end_turn" });
    await sending;
    const answer = useAssistant.getState().chats.notes.messages[1];
    expect(answer.text).toBe("Tidying it. Done.");
    expect(answer.tools).toEqual([{ id: "t1", title: "sed -i s/a/b/ Plan.md", kind: "edit", status: "completed", locations: ["/notes/Plan.md"], at: 12 }]);
  });

  it("keeps the active parallel tool in the status when another tool finishes", async () => {
    let emit: Parameters<typeof runAssistant>[2] | undefined;
    let finish!: (value: { stopReason: string }) => void;
    vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
    const sending = useAssistant.getState().send("notes", "Read both notes", []);
    await vi.waitFor(() => expect(emit).toBeDefined());
    emit!({ kind: "tool", text: JSON.stringify({ id: "read", kind: "execute", status: "in_progress", command: "cat Plan.md", cwd: "/notes" }) });
    emit!({ kind: "tool", text: JSON.stringify({ id: "other", kind: "execute", status: "in_progress" }) });
    emit!({ kind: "tool", text: JSON.stringify({ id: "other", status: "completed" }) });
    expect(useAssistant.getState().runs.notes?.activity).toBe("Reading Plan.md…");
    emit!({ kind: "text", text: "I found the plan." });
    expect(useAssistant.getState().runs.notes?.activity).toBe("Reading Plan.md…");
    finish({ stopReason: "end_turn" });
    await sending;
    expect(useAssistant.getState().runs.notes).toBeUndefined();
  });
});

describe("turn checkpoints", () => {
  beforeEach(() => {
    store.target = { kind: "folder", path: "/notes" };
    checkpoints.summary = { changed: ["plan.md"], created: ["ideas/new.md"], deleted: [], moved: [["a.md", "b.md"]], yours: ["mine.md"] };
    checkpoints.outcome = { restored: ["ideas/new.md", "plan.md"], skipped: [["a.md", "changed since, so it was left as is"]] };
    checkpoints.noteOutcome = { restored: true, reason: null };
    vi.mocked(flushOpenEditors).mockClear();
  });
  afterEach(() => { store.target = null; });

  it("snapshots the folder before the agent runs and records what the turn changed", async () => {
    vi.mocked(invoke).mockClear();
    await useAssistant.getState().send("notes", "Tidy the plan", []);
    const calls = vi.mocked(invoke).mock.calls.map(([command]) => command);
    expect(calls.indexOf("checkpoint_create")).toBeLessThan(calls.indexOf("checkpoint_finish"));
    expect(vi.mocked(invoke).mock.invocationCallOrder[calls.indexOf("checkpoint_create")]).toBeLessThan(vi.mocked(runAssistant).mock.invocationCallOrder[0]);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("checkpoint_finish", { id: "cp1" });
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toEqual({ id: "cp1", state: "applied", summary: checkpoints.summary });
  });

  it("keeps no checkpoint for a turn that changed nothing, or outside a folder", async () => {
    checkpoints.summary = { changed: [], created: [], deleted: [], moved: [], yours: [] };
    await useAssistant.getState().send("notes", "Just a question", []);
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toBeUndefined();
    store.target = { kind: "file", path: "/elsewhere/a.md" };
    vi.mocked(invoke).mockClear();
    await useAssistant.getState().send("notes", "And another", []);
    expect(vi.mocked(invoke).mock.calls.some(([command]) => command === "checkpoint_create")).toBe(false);
  });

  it.each([
    { retitled: [{ path: "plan.md", from: "Plan", to: "New plan", edited: false }] },
    { relinked: ["plan.md"] },
  ])("keeps the summary and Undo when the only changes are $retitled $relinked", async (changes) => {
    checkpoints.summary = { changed: [], created: [], deleted: [], moved: [], yours: [], ...changes };
    await useAssistant.getState().send("notes", "Change the title", []);
    const message = useAssistant.getState().chats.notes.messages[1];
    expect(message.checkpoint).toMatchObject({ id: "cp1", summary: changes });
    vi.mocked(invoke).mockClear();
    await useAssistant.getState().toggleEdits("notes", message.id);
    expect(invoke).toHaveBeenCalledWith("checkpoint_restore", { id: "cp1", undo: true });
  });

  it("undoes and redoes the whole turn, saving open notes first and listing what it left alone", async () => {
    await useAssistant.getState().send("notes", "Tidy the plan", []);
    const id = useAssistant.getState().chats.notes.messages[1].id;
    vi.mocked(flushOpenEditors).mockClear();
    await useAssistant.getState().toggleEdits("notes", id);
    expect(vi.mocked(flushOpenEditors)).toHaveBeenCalled();
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("checkpoint_restore", { id: "cp1", undo: true });
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toMatchObject({ state: "applied", undonePaths: ["plan.md", "ideas/new.md"], skipped: [["a.md", "changed since, so it was left as is"]] });
    expect(store.refreshTree).toHaveBeenCalled();
    checkpoints.outcome = { restored: ["plan.md"], skipped: [] };
    await useAssistant.getState().toggleEdits("notes", id);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("checkpoint_restore", { id: "cp1", undo: true });
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint?.state).toBe("undone");
    await useAssistant.getState().toggleEdits("notes", id);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("checkpoint_restore", { id: "cp1", undo: false });
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toMatchObject({ state: "applied", skipped: [] });
  });

  it("undoes one note, preserves other notes and reports conflicts without changing state", async () => {
    await useAssistant.getState().send("notes", "Tidy the plan", []);
    const id = useAssistant.getState().chats.notes.messages[1].id;
    await useAssistant.getState().toggleCheckpointNote("notes", id, "plan.md");
    expect(invoke).toHaveBeenCalledWith("checkpoint_restore_note", { id: "cp1", path: "plan.md", undo: true });
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toMatchObject({ state: "applied", undonePaths: ["plan.md"] });
    checkpoints.noteOutcome = { restored: false, reason: "The note changed since the turn." };
    await useAssistant.getState().toggleCheckpointNote("notes", id, "ideas/new.md");
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toMatchObject({ undonePaths: ["plan.md"], error: "The note changed since the turn." });
    checkpoints.noteOutcome = { restored: true, reason: null };
    await useAssistant.getState().toggleCheckpointNote("notes", id, "plan.md");
    expect(invoke).toHaveBeenCalledWith("checkpoint_restore_note", { id: "cp1", path: "plan.md", undo: false });
    expect(useAssistant.getState().chats.notes.messages[1].checkpoint).toMatchObject({ state: "applied", undonePaths: [] });
  });
});

describe("agent modes", () => {
  it("sends the mode chosen for the agent in use, and remembers it", async () => {
    useAssistant.getState().setAgent("codex");
    useAssistant.getState().setMode("codex", "read-only");
    useAssistant.getState().setMode("claude", "plan");
    await useAssistant.getState().send("notes", "Look but don't touch", []);
    expect(chatCalls()[0][3]).toMatchObject({ agent: "codex", mode: "read-only" });
    expect(JSON.parse(localStorage.getItem("glade-assistant-v1")!).state.modes).toEqual({ codex: "read-only", claude: "plan" });
    useAssistant.getState().setAgent("antigravity");
    await useAssistant.getState().send("notes", "Another", []);
    expect(chatCalls()[1][3]?.mode).toBeUndefined();
    expect(chatCalls()[1][3]?.agent).toBe("antigravity");
    useAssistant.setState({ agent: null, modes: {} });
  });
});
