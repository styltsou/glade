import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvalIsWaiting, cleanTitle, fitAssistantWidth, isRealTitle, maxAssistantWidth, useAssistant, type Conversation } from "./assistant";
import { assistantEditorFor, runAssistant, type AssistantEditor, type AssistantSnapshot } from "@/lib/assistant";
import { notifyNoteMove } from "@/lib/noteMoves";
import { invoke } from "@tauri-apps/api/core";

// The app's rename actions, as the chat calls them.
const store = vi.hoisted(() => ({
  target: null,
  commitTitle: vi.fn(async (_path: string, _title: string, _onRenamed?: (to: string) => void) => true),
  renameFile: vi.fn(async (_path: string, name: string, onRenamed?: (to: string) => void) => { onRenamed?.(`${name}.md`); return null; }),
  renameFolder: vi.fn(async () => null),
  moveEntry: vi.fn(async (_from: string, _to: string, _updateLinks?: boolean) => null as string | null),
  deleteEntry: vi.fn(async (_path: string) => null as string | null),
  refreshTree: vi.fn(async () => {}),
  openNote: vi.fn(),
}));
vi.mock("@/store", () => ({ useStore: { getState: () => store } }));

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
      default: throw new Error(`Unexpected command ${command}`);
    }
  }),
}));
vi.mock("@/lib/assistant", async (original) => ({
  ...await original<typeof import("@/lib/assistant")>(),
  // Title requests get no answer by default, so chats keep their first-message title.
  runAssistant: vi.fn(async (_id, _prompt, emit, options) => { if (!options?.conversation?.startsWith("title-")) emit({ kind: "text", text: "A response" }); return { stopReason: "end_turn" }; }),
  stopAssistant: vi.fn(async () => {}),
  forgetConversation: vi.fn(async () => {}),
  assistantEditorFor: vi.fn(() => undefined),
}));

beforeEach(() => {
  localStorage.clear(); saved.clear(); useAssistant.setState({ chats: {}, history: {}, runs: {}, alwaysAllowed: [] }); vi.mocked(runAssistant).mockClear();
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
  let emit!: Parameters<typeof runAssistant>[2];
  let finish!: (value: { stopReason: string }) => void;
  vi.mocked(runAssistant).mockImplementationOnce((_id, _prompt, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
  const pending = useAssistant.getState().send("notes", "First request", []);
  useAssistant.getState().newChat("notes");
  emit({ kind: "text", text: "Late old answer" });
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

it("applies an answer's edits to the open note and keeps the blocks out of the chat", async () => {
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "text", text: removeChecked }); return { stopReason: "end_turn" }; });
  await useAssistant.getState().send("notes", "Delete the checked items", [snapshot]);
  expect(note.source).toBe("# Groceries\n\n- [ ] Bread\n");
  const answer = useAssistant.getState().chats.notes.messages[1];
  expect(answer.edits).toMatchObject([{ path: "groceries.md", title: "Groceries", status: "applied", changes: 1 }]);
  // The follow-up for a warm session carries only the new message.
  const options = chatCalls()[0][3];
  expect(JSON.parse(options!.next!).newMessage.content).toBe("Delete the checked items");
});

it("undoes and redoes an edit, but never over later work", async () => {
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "text", text: removeChecked }); return { stopReason: "end_turn" }; });
  await useAssistant.getState().send("notes", "Delete the checked items", [snapshot]);
  const id = useAssistant.getState().chats.notes.messages[1].id;
  await useAssistant.getState().toggleEdits("notes", id);
  expect(note.source).toBe("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  await useAssistant.getState().toggleEdits("notes", id);
  expect(note.source).toBe("# Groceries\n\n- [ ] Bread\n");
  note.source += "- [ ] Typed after the edit\n";
  await useAssistant.getState().toggleEdits("notes", id);
  expect(note.source).toContain("Typed after the edit");
  expect(useAssistant.getState().chats.notes.messages[1].edits?.[0]).toMatchObject({ status: "applied", error: "changed since, so it was left as is" });
});

it("applies each change while the answer is still streaming", async () => {
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n- [ ] Bread\n- [x] Eggs\n");
  let midway = "";
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => {
    emit({ kind: "text", text: 'Removing them.\n\n<glade-edit note="Groceries">\n<<<<<<< SEARCH\n- [x] Milk\n=======\n>>>>>>> REPLACE\n' });
    await vi.waitFor(() => expect(note.source).not.toContain("Milk"));
    midway = note.source;
    emit({ kind: "text", text: '<<<<<<< SEARCH\n- [x] Eggs\n=======\n>>>>>>> REPLACE\n</glade-edit>' });
    return { stopReason: "end_turn" };
  });
  await useAssistant.getState().send("notes", "Delete the checked items", [snapshot]);
  // The first change was in the note before the answer had finished.
  expect(midway).toBe("# Groceries\n\n- [ ] Bread\n- [x] Eggs\n");
  expect(note.source).toBe("# Groceries\n\n- [ ] Bread\n");
  expect(useAssistant.getState().chats.notes.messages[1].edits).toMatchObject([{ path: "groceries.md", changes: 2, status: "applied", before: "# Groceries\n\n- [x] Milk\n- [ ] Bread\n- [x] Eggs\n" }]);
});

it("keeps changes already made when an answer is cut off, but renames nothing", async () => {
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n");
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => {
    emit({ kind: "text", text: removeChecked + '\n<glade-rename note="Groceries" title="Done" />' });
    return { stopReason: "max_tokens" };
  });
  await useAssistant.getState().send("notes", "Delete the checked items", [snapshot]);
  expect(note.source).toBe("# Groceries\n\n");
  expect(store.commitTitle).not.toHaveBeenCalled();
});

it("renames through the app, and undoes renames before text", async () => {
  // File renames ask first; this test is about the renames themselves.
  useAssistant.setState({ alwaysAllowed: ["rename"] });
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  store.commitTitle.mockClear();
  store.renameFile.mockClear();
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => {
    emit({ kind: "text", text: removeChecked + '\n<glade-rename note="Groceries" title="Weekly groceries" />\n<glade-rename file="groceries.md" name="weekly-groceries" />' });
    return { stopReason: "end_turn" };
  });
  await useAssistant.getState().send("notes", "Clean up and rename it", [snapshot]);
  expect(store.commitTitle).toHaveBeenCalledWith("groceries.md", "Weekly groceries", expect.any(Function));
  expect(store.renameFile).toHaveBeenCalledWith("groceries.md", "weekly-groceries", expect.any(Function), true);
  const message = useAssistant.getState().chats.notes.messages[1];
  expect(message.edits?.map((e) => [e.kind ?? "edit", e.target, e.status])).toEqual([["edit", undefined, "applied"], ["rename", "title", "applied"], ["rename", "file", "applied"]]);
  expect(message.edits?.[2]).toMatchObject({ fromPath: "groceries.md", path: "weekly-groceries.md", before: "groceries", after: "weekly-groceries" });

  const calls: string[] = [];
  store.renameFile.mockImplementationOnce(async (path: string, name: string) => {
    calls.push(`file ${path} → ${name}`);
    notifyNoteMove({ scope: "notes", from: path, to: `${name}.md` });
    return null;
  });
  await useAssistant.getState().toggleEdits("notes", message.id);
  // Reverse order: the file name, then the title, then the text.
  expect(calls).toEqual(["file weekly-groceries.md → groceries"]);
  expect(note.source).toBe("# Groceries\n\n- [x] Milk\n- [ ] Bread\n");
  expect(useAssistant.getState().chats.notes.messages[1].edits?.every((e) => e.status === "undone")).toBe(true);
});
it("saves each chat with a title, and keeps it in history after New chat", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  await useAssistant.getState().send("notes", "Plan the launch week\nwith details", []);
  await vi.waitFor(() => expect(saved.size).toBe(1));
  const first = [...saved.values()][0];
  expect(first).toMatchObject({ scope: "notes", title: "Plan the launch week" });
  expect(first.messages.map((m) => m.text)).toEqual(["Plan the launch week\nwith details", "A response"]);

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

it("gives the chat up to 40% of the window, at most 900px, while the note keeps at least 480px", () => {
  expect(maxAssistantWidth(2560)).toBe(900); // 27"
  expect(maxAssistantWidth(1728)).toBe(691); // 16"
  expect(maxAssistantWidth(1440)).toBe(576); // 13-14"
  expect(maxAssistantWidth(1280)).toBe(512);
  expect(maxAssistantWidth(700)).toBe(340);
  // The chosen width is drawn smaller in a small window, but kept for a bigger one.
  expect(fitAssistantWidth(900, 1440)).toBe(576);
  expect(fitAssistantWidth(900, 2560)).toBe(900);
  expect(fitAssistantWidth(200, 2560)).toBe(340);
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

describe("approval for file and folder actions", () => {
  const answerWith = (actions: string) => {
    vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "text", text: `Tidying up.\n${actions}` }); return { stopReason: "end_turn" }; });
  };
  /** Sends, waits for the card, answers it, and lets the turn finish. */
  async function sendAndAnswer(decision: "once" | "chat" | "always" | "deny" | null, snapshot: AssistantSnapshot) {
    const sending = useAssistant.getState().send("notes", "Tidy up", [snapshot]);
    if (decision) {
      await vi.waitFor(() => expect(approvalIsWaiting(useAssistant.getState().chats.notes.messages.slice(-1)[0]!.id)).toBe(true));
      const answer = useAssistant.getState().chats.notes.messages.slice(-1)[0]!;
      expect(useAssistant.getState().runs.notes?.activity).toBe("Waiting for your approval…");
      useAssistant.getState().answerApproval("notes", answer.id, decision);
    }
    await sending;
    return useAssistant.getState().chats.notes.messages.slice(-1)[0]!;
  }

  it("asks before a move, and does it once allowed", async () => {
    const { snapshot } = openNote("# Groceries\n");
    answerWith('<glade-move file="groceries.md" to="lists" />');
    const answer = await sendAndAnswer("once", snapshot);
    expect(answer.approval).toEqual({ requests: [{ kind: "move", target: "file", label: "Move note “groceries.md” to “lists”" }], decision: "once" });
    expect(store.moveEntry).toHaveBeenCalledWith("groceries.md", "lists/groceries.md", true);
    expect(answer.edits).toMatchObject([{ kind: "move", path: "lists/groceries.md", fromPath: "groceries.md", status: "applied", before: "", after: "lists" }]);
    // Allowed once only: the next move asks again.
    answerWith('<glade-move file="groceries.md" to="archive" />');
    const again = await sendAndAnswer("deny", snapshot);
    expect(again.edits).toMatchObject([{ kind: "move", status: "declined" }]);
    expect(store.moveEntry).toHaveBeenCalledTimes(1);
  });

  it("does nothing it was not allowed to, while text edits and title changes need no approval", async () => {
    const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n");
    answerWith(`${removeChecked.split("\n\n")[1]}\n<glade-rename note="Groceries" title="Shopping" />\n<glade-delete file="groceries.md" />`);
    const answer = await sendAndAnswer("deny", snapshot);
    expect(note.source).toBe("# Shopping\n\n");
    expect(store.deleteEntry).not.toHaveBeenCalled();
    expect(answer.approval?.requests.map((r) => r.kind)).toEqual(["delete"]);
    expect(answer.edits?.map((e) => [e.kind ?? "edit", e.status])).toEqual([["edit", "applied"], ["rename", "applied"], ["delete", "declined"]]);
  });

  it("stops asking for the rest of the chat, and only that chat", async () => {
    const { snapshot } = openNote("# Groceries\n");
    answerWith('<glade-rename file="groceries.md" name="shopping" />');
    await sendAndAnswer("chat", snapshot);
    expect(useAssistant.getState().chats.notes.allowed).toEqual(["rename"]);
    answerWith('<glade-rename file="shopping.md" name="weekly" />');
    const second = await sendAndAnswer(null, snapshot);
    expect(second.approval).toBeUndefined();
    // A new chat asks again.
    useAssistant.getState().newChat("notes");
    answerWith('<glade-rename file="weekly.md" name="list" />');
    const fresh = await sendAndAnswer("deny", snapshot);
    expect(fresh.approval?.decision).toBe("deny");
  });

  it("always allows a kind of action until it is revoked", async () => {
    const { snapshot } = openNote("# Groceries\n");
    answerWith('<glade-delete file="groceries.md" />');
    await sendAndAnswer("always", snapshot);
    expect(useAssistant.getState().alwaysAllowed).toEqual(["delete"]);
    expect(JSON.parse(localStorage.getItem("glade-assistant-v1")!).state.alwaysAllowed).toEqual(["delete"]);
    useAssistant.getState().newChat("notes");
    answerWith('<glade-delete file="groceries.md" />');
    expect((await sendAndAnswer(null, snapshot)).approval).toBeUndefined();
    useAssistant.getState().revokeAlwaysAllowed("delete");
    useAssistant.getState().newChat("notes");
    answerWith('<glade-delete file="groceries.md" />');
    expect((await sendAndAnswer("deny", snapshot)).approval?.decision).toBe("deny");
  });

  it("treats Stop while a card waits as a no", async () => {
    const { snapshot } = openNote("# Groceries\n");
    answerWith('<glade-delete file="groceries.md" />');
    const sending = useAssistant.getState().send("notes", "Tidy up", [snapshot]);
    await vi.waitFor(() => expect(approvalIsWaiting(useAssistant.getState().chats.notes.messages.slice(-1)[0]!.id)).toBe(true));
    await useAssistant.getState().stop("notes");
    await sending;
    expect(store.deleteEntry).not.toHaveBeenCalled();
    expect(useAssistant.getState().chats.notes.messages.slice(-1)[0]!.approval?.decision).toBe("deny");
  });

  it("undoes a delete from the trash and a move by moving back", async () => {
    const { snapshot } = openNote("# Groceries\n");
    useAssistant.setState({ alwaysAllowed: ["move", "delete"] });
    answerWith('<glade-move file="groceries.md" to="lists" />\n<glade-delete folder="lists" />');
    // A folder holding an attached note may be deleted: the note is in it after the move.
    store.moveEntry.mockImplementationOnce(async (from: string, to: string) => { notifyNoteMove({ scope: "notes", from, to }); return null; });
    const answer = await sendAndAnswer(null, snapshot);
    expect(answer.edits?.map((e) => [e.kind, e.status, e.path])).toEqual([["move", "applied", "lists/groceries.md"], ["delete", "applied", "lists"]]);
    await useAssistant.getState().toggleEdits("notes", answer.id);
    // Reverse order: the folder comes back from the trash, then the note moves back out.
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("restore_entry", { path: "lists" });
    expect(store.moveEntry).toHaveBeenLastCalledWith("lists/groceries.md", "groceries.md", true);
    expect(useAssistant.getState().chats.notes.messages.slice(-1)[0]!.edits?.every((e) => e.status === "undone")).toBe(true);
  });
});
