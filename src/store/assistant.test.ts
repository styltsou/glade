import { beforeEach, expect, it, vi } from "vitest";
import { useAssistant } from "./assistant";
import { assistantEditorFor, runAssistant, type AssistantEditor, type AssistantSnapshot } from "@/lib/assistant";

vi.mock("@/store", () => ({ useStore: { getState: () => ({ target: null }) } }));
vi.mock("@/lib/assistant", async (original) => ({
  ...await original<typeof import("@/lib/assistant")>(),
  runAssistant: vi.fn(async (_id, _prompt, emit) => { emit({ kind: "text", text: "A response" }); return { stopReason: "end_turn" }; }),
  stopAssistant: vi.fn(async () => {}),
  forgetConversation: vi.fn(async () => {}),
  assistantEditorFor: vi.fn(() => undefined),
}));

beforeEach(() => { localStorage.clear(); useAssistant.setState({ chats: {}, runs: {} }); vi.mocked(runAssistant).mockClear(); });

it("retains the original unsaved note snapshot in later turns after its chip is removed", async () => {
  const snapshot: AssistantSnapshot = { scope: "notes", path: "draft.md", title: "Draft", content: "Unsaved note text", document: "{}", from: 0, to: 0, selected: "", editable: true, raw: false, blocked: false };
  await useAssistant.getState().send("notes", "Summarize this", [snapshot]);
  snapshot.content = "Changed later";
  await useAssistant.getState().send("notes", "What did it say?", []);
  const prompt = vi.mocked(runAssistant).mock.calls[1][1];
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
  const options = vi.mocked(runAssistant).mock.calls[0][3];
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

it("does not apply edits from a cut-off answer", async () => {
  const { note, snapshot } = openNote("# Groceries\n\n- [x] Milk\n");
  vi.mocked(runAssistant).mockImplementationOnce(async (_id, _prompt, emit) => { emit({ kind: "text", text: removeChecked }); return { stopReason: "max_tokens" }; });
  await useAssistant.getState().send("notes", "Delete the checked items", [snapshot]);
  expect(note.source).toBe("# Groceries\n\n- [x] Milk\n");
  expect(useAssistant.getState().chats.notes.messages[1].edits).toBeUndefined();
});
