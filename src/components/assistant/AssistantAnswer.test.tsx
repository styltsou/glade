import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantAnswer } from "./AssistantAnswer";
import type { ChatMessage } from "@/store/assistant";

const openNote = vi.hoisted(() => vi.fn());
const checkpointReview = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: checkpointReview }));
vi.mock("@/store", () => ({ useStore: { getState: () => ({ openNote, target: { kind: "folder", path: "/notes" } }) } }));
vi.mock("@/components/assistant/useNoteLookup", () => ({ useNoteLookup: () => () => ({ exists: true }) }));
// Only the answer with this id has a card waiting for its approval.
vi.mock("@/store/assistant", () => ({ approvalIsWaiting: (id: string) => id === "waiting" }));
vi.mock("@/components/ui/tooltip", () => ({ Tip: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/relativeTime", () => ({ useMinuteClock: () => 0, exactTime: () => "", whenUpdated: () => "" }));

const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  host.replaceChildren();
  vi.unstubAllGlobals();
  checkpointReview.mockReset();
});

it("reviews saved checkpoint changes separately from tool details and keeps Undo available", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  checkpointReview.mockResolvedValue({ before: "# Plan\nold", after: "# Plan\nnew", large: false });
  const undo = vi.fn();
  const undoNote = vi.fn();
  const message: ChatMessage = { id: "review", role: "assistant", text: "Done.", state: "complete", checkpoint: {
    id: "cp", state: "applied", summary: { changed: ["plan.md"], created: [], deleted: [], moved: [], yours: [] },
  } };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={undo} onToggleNote={undoNote} />));
  expect(host.textContent).toContain("Review changes");
  expect(checkpointReview).not.toHaveBeenCalled();
  const review = host.querySelector<HTMLDetailsElement>(".assistant-review")!;
  expect(review.querySelector("summary")?.lastElementChild?.classList.contains("assistant-disclosure-chevron")).toBe(true);
  expect(review.querySelector("summary svg")?.getAttribute("aria-hidden")).toBe("true");
  await act(async () => { review.open = true; });
  const note = host.querySelector<HTMLDetailsElement>(".assistant-review-note")!;
  expect(note.querySelector("summary")?.lastElementChild?.classList.contains("assistant-disclosure-chevron")).toBe(true);
  await act(async () => { note.open = true; note.dispatchEvent(new Event("toggle")); });
  expect(checkpointReview).toHaveBeenCalledWith("checkpoint_review", { id: "cp", path: "plan.md" });
  expect(host.querySelector(".assistant-tool-lines")?.textContent).toContain("− old");
  expect(host.querySelector(".assistant-tool-lines")?.textContent).toContain("+ new");
  expect(host.textContent).toContain("changes are saved");
  expect(host.querySelector('button[aria-label="Undo changes"]')).not.toBeNull();
  await act(async () => note.querySelector<HTMLButtonElement>(".assistant-review-undo")!.click());
  expect(undoNote).toHaveBeenCalledWith("plan.md");
  await act(async () => host.querySelector<HTMLButtonElement>(".assistant-review > .assistant-review-undo")!.click());
  expect(undo).toHaveBeenCalledOnce();
});

it("shows mixed note states and explains a refused restore beside the note", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  checkpointReview.mockResolvedValue({ before: "old", after: "new", large: false });
  const message: ChatMessage = { id: "mixed", role: "assistant", text: "Done.", state: "complete", checkpoint: {
    id: "cp", state: "applied", undonePaths: ["plan.md"], errorPath: "other.md", error: "The note changed since the turn.",
    summary: { changed: ["plan.md", "other.md"], created: [], deleted: [], moved: [], yours: [] },
  } };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  expect(host.textContent).toContain("Some changes have been undone.");
  expect(host.textContent).toContain("Edited plan.md  undone");
  expect(host.querySelector(".assistant-edits li")?.textContent).toBe("Edited plan  undone");
  expect(host.querySelector('.assistant-edits li [data-slot="inline-separator"]')).not.toBeNull();
  expect(host.textContent).not.toContain("·");
  expect(host.querySelector('button[aria-label="Redo changes to plan.md"]')).not.toBeNull();
  expect(host.querySelector('button[aria-label="Undo changes to other.md"]')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("The note changed since the turn.");
});

it("offers Undo for an edits-only answer and opens the edit's current path after Undo", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const onToggleEdits = vi.fn();
  const message: ChatMessage = {
    id: "answer", role: "assistant", text: '<glade-rename file="draft.md" name="renamed" />', state: "complete",
    edits: [{ kind: "rename", target: "file", path: "new/draft.md", fromPath: "old/draft.md", title: "Draft", changes: 1, status: "undone", before: "draft", after: "renamed" }],
  };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={onToggleEdits} />));
  const redo = host.querySelector<HTMLButtonElement>('button[aria-label="Redo changes"]');
  expect(redo).not.toBeNull();
  await act(async () => { redo!.click(); host.querySelector<HTMLButtonElement>(".assistant-edit-note")!.click(); });
  expect(onToggleEdits).toHaveBeenCalledOnce();
  expect(openNote).toHaveBeenCalledWith("new/draft.md");
});

const requests = [
  { kind: "move" as const, target: "file" as const, label: "Move note “groceries.md” to “lists”" },
  { kind: "delete" as const, target: "folder" as const, label: "Delete folder “old drafts” (to the system trash)" },
];

it("asks before file actions: once, for this chat, always, or not", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const onApprove = vi.fn();
  const message: ChatMessage = { id: "waiting", role: "assistant", text: "I'll tidy up.", state: "complete", approval: { requests } };
  await act(async () => root.render(<AssistantAnswer message={message} running copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} onApprove={onApprove} />));
  expect(host.querySelector(".assistant-approval-title")!.textContent).toBe("Allow these changes?");
  expect([...host.querySelectorAll(".assistant-approval-list li")].map((li) => li.textContent)).toEqual(requests.map((r) => r.label));
  const buttons = [...host.querySelectorAll<HTMLButtonElement>(".assistant-approval-actions button")];
  expect(buttons.map((b) => b.textContent)).toEqual(["Allow once", "Allow for this chat", "Always allow", "Don't allow"]);
  await act(async () => buttons[1].click());
  expect(onApprove).toHaveBeenCalledWith("chat");
});

it("shows the decision once answered, and an expired card after a restart", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const answered: ChatMessage = { id: "done", role: "assistant", text: "Done.", state: "complete", approval: { requests, decision: "deny" },
    edits: [{ kind: "delete", target: "folder", path: "old drafts", title: requests[1].label, changes: 1, status: "declined" }] };
  await act(async () => root.render(<AssistantAnswer message={answered} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  expect(host.querySelector(".assistant-approval-title")!.textContent).toBe("Not allowed");
  expect(host.querySelector(".assistant-approval-actions")).toBeNull();
  expect(host.querySelector('.assistant-edit[data-status="declined"]')!.textContent).toBe(`Not allowed: ${requests[1].label}`);
  // Undo has nothing to reverse when nothing was done.
  expect(host.querySelector('button[aria-label="Undo changes"]')).toBeNull();

  const expired: ChatMessage = { id: "old", role: "assistant", text: "Done.", state: "complete", approval: { requests } };
  await act(async () => root.render(<AssistantAnswer message={expired} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  expect(host.querySelector(".assistant-approval-title")!.textContent).toContain("expired");
  expect(host.querySelector(".assistant-approval-actions")).toBeNull();
});

it("lists created folders and notes, and opens a created note", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  openNote.mockClear();
  const message: ChatMessage = {
    id: "created", role: "assistant", text: "Added a plan.", state: "complete",
    edits: [
      { kind: "create", target: "folder", path: "Areas", title: "Areas", changes: 1, status: "applied", before: "", after: "" },
      { kind: "create", target: "file", path: "Areas/Plan.md", title: "Plan", changes: 1, status: "applied", before: "", after: "# Plan\n" },
      { kind: "create", target: "file", path: "", title: "Taken.md", changes: 1, status: "failed", error: "A file with that name already exists" },
    ],
  };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  const lines = [...host.querySelectorAll(".assistant-edit")].map((li) => li.textContent);
  expect(lines).toEqual(["Created folder Areas", "Created Plan", "Couldn't create Taken.md: A file with that name already exists"]);
  await act(async () => host.querySelector<HTMLButtonElement>(".assistant-edit-note")!.click());
  expect(openNote).toHaveBeenCalledWith("Areas/Plan.md");
});

it("asks in plain words, keeps the command one click away, then shows one line per request", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const onPermission = vi.fn();
  const options = [{ id: "no", name: "Reject", kind: "reject_once" }, { id: "yes", name: "Allow", kind: "allow_once" }, { id: "always", name: "Always Allow", kind: "allow_always" }];
  const message: ChatMessage = {
    id: "asking", role: "assistant", text: "I'll delete it.", state: "incomplete",
    permissions: [
      { id: "r0", title: "Edit plan.md", kind: "edit", locations: ["/notes/plan.md"], options, answer: { name: "Always Allow", allowed: true } },
      { id: "r1", title: "rm old.md", kind: "execute", detail: "rm old.md", locations: [], options },
    ],
  };
  const render = (running: boolean) => act(async () => root.render(<AssistantAnswer message={message} running={running} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} onPermission={onPermission} />));
  await render(true);
  expect(host.querySelector(".assistant-permission-done")?.textContent).toBe("Always allowed: edit plan");
  const card = host.querySelector('[aria-label="Approve the agent\'s request"]')!;
  expect(card.querySelector(".assistant-approval-title")?.textContent).toBe("The agent wants to run a command in your notes folder");
  expect(card.querySelector("details summary")?.textContent).toBe("Show command");
  expect(card.querySelector("details summary")?.lastElementChild?.classList.contains("assistant-disclosure-chevron")).toBe(true);
  expect(card.querySelector("details code")?.textContent).toBe("rm old.md");
  // Allowing first, refusing last, with the agent's own names.
  const buttons = [...card.querySelectorAll(".assistant-approval-actions button")];
  expect(buttons.map((b) => b.textContent)).toEqual(["Allow", "Always Allow", "Reject"]);
  await act(async () => (buttons[2] as HTMLButtonElement).click());
  expect(onPermission).toHaveBeenCalledWith("r1", "no");
  // A saved chat can't answer any more.
  await render(false);
  expect([...host.querySelectorAll(".assistant-permission-done")].map((p) => p.textContent)).toEqual(["Always allowed: edit plan", "Expired: run a command in your notes folder"]);
});


it("moves waiting permissions out of the answer while retaining the decision in history", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const card = { id: "r", title: "rm old.md", kind: "execute", locations: [], options: [{ id: "no", name: "Reject", kind: "reject_once" }] };
  const message: ChatMessage = { id: "asking", role: "assistant", text: "", state: "incomplete", permissions: [card] };
  const render = () => act(async () => root.render(<AssistantAnswer message={message} running copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} permissionsInComposer />));
  await render();
  expect(host.querySelector(".assistant-approval")).toBeNull();
  message.permissions = [{ ...card, answer: { name: "Reject", allowed: false } }];
  await render();
  expect(host.querySelector(".assistant-permission-done")?.textContent).toBe("Declined: run a command in your notes folder");
});

it("keeps Codex command buttons plain, preserves approval scope and leaves editor focus alone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(host);
  const editor = document.createElement("textarea");
  document.body.append(editor);
  editor.focus();
  root = createRoot(host);
  const onPermission = vi.fn();
  const scope = "Yes, and don't ask again for commands that start with `mv inbox/Roadmap.md archive/Roadmap.md`";
  const message: ChatMessage = {
    id: "codex-permission", role: "assistant", text: "", state: "incomplete",
    permissions: [{ id: "r1", title: "mv inbox/Roadmap.md archive/Roadmap.md", kind: "execute", detail: "mv inbox/Roadmap.md archive/Roadmap.md", locations: [], options: [
      { id: "allow_once", name: "Yes, proceed", kind: "allow_once" },
      { id: "accept_execpolicy_amendment", name: scope, kind: "allow_always" },
      { id: "cancel", name: "No, and tell Codex what to do differently", kind: "reject_once" },
    ] }],
  };
  try {
    await act(async () => root.render(<AssistantAnswer message={message} running copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} onPermission={onPermission} />));
    expect(document.activeElement).toBe(editor);
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".assistant-approval-actions button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Allow once", "Allow similar commands", "Don't allow"]);
    const details = host.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain(scope);
    await act(async () => buttons[1].click());
    expect(onPermission).toHaveBeenCalledWith("r1", "accept_execpolicy_amendment");
  } finally {
    editor.remove();
    host.remove();
  }
});

it("keeps separate sentences when hiding a tool between provider messages", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const text = "I will read the note.Friday.";
  const message: ChatMessage = {
    id: "joined", role: "assistant", text, state: "complete",
    tools: [{ id: "read", kind: "read", status: "completed", at: "I will read the note.".length }],
  };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  expect([...host.querySelectorAll(".assistant-markdown p")].map((p) => p.textContent)).toEqual(["I will read the note.", "Friday."]);
  expect(host.querySelectorAll(".assistant-tool")).toHaveLength(0);
  expect(message.text).toBe(text);
});

it("shows each step where it happened, with file links and changed lines, under Details", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  openNote.mockClear();
  const message: ChatMessage = {
    id: "tools", role: "assistant", text: "Looking first. Then editing. All done.", state: "complete",
    tools: [
      { id: "r", title: "Read Plan.md", kind: "read", status: "completed", locations: ["/notes/Plan.md"], at: 15 },
      { id: "e", title: "Edit Plan.md", kind: "edit", status: "completed", diffs: [{ path: "/notes/Plan.md", old: "- one\n", new: "- one\n- two\n" }], at: 30 },
      { id: "x", title: "Run git push", kind: "execute", status: "failed", output: "rejected", at: 30 },
      { id: "p", title: "Run rm old.md", kind: "execute", status: "pending", at: 39 },
    ],
  };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  const answer = host.querySelector(".assistant-answer")!;
  // A finished answer reads as text: its steps stay out of the way until Details.
  expect(host.querySelectorAll(".assistant-tool")).toHaveLength(0);
  expect(answer.querySelector(".assistant-markdown")?.textContent).toContain("Looking first. Then editing. All done.");
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Show details"]')!.click());
  // Text, the read, more text, then both later calls together, then the rest.
  expect([...answer.children].map((el) => el.className)).toEqual(["assistant-markdown", "assistant-tools", "assistant-markdown", "assistant-tools", "assistant-markdown", "assistant-tools", "assistant-answer-actions"]);
  const tools = [...host.querySelectorAll(".assistant-tool")];
  expect(tools.map((t) => t.getAttribute("data-status"))).toEqual(["completed", "completed", "failed", "pending"]);
  expect(tools[3].textContent).toBe("Run rm old.md  not finished");
  expect(tools[1].textContent).toContain("+1 −0");
  expect(tools[1].querySelector("summary")?.lastElementChild?.classList.contains("assistant-disclosure-chevron")).toBe(true);
  expect(tools[2].querySelector("summary")?.lastElementChild?.classList.contains("assistant-disclosure-chevron")).toBe(true);
  expect(tools[1].querySelector(".assistant-tool-lines")?.textContent).toContain("+ - two");
  expect(tools[2].textContent).toContain("failed");
  // Nothing spins in a finished answer.
  expect(host.querySelector("[data-spin]")).toBeNull();
  // A note inside the open folder opens by its path there.
  await act(async () => tools[0].querySelector<HTMLButtonElement>(".assistant-edit-note")!.click());
  expect(openNote).toHaveBeenCalledWith("Plan.md");
});

it("lists what a turn changed, offers Undo for all of it, and says what Undo left alone", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const onToggleEdits = vi.fn();
  const summary = { changed: ["plan.md"], created: ["ideas/new.md"], deleted: ["old.md"], moved: [["a.md", "b.md"]] as [string, string][], yours: ["mine.md"], relinked: ["index.md"] };
  const render = (checkpoint: ChatMessage["checkpoint"]) => act(async () => root.render(<AssistantAnswer message={{ id: "turn", role: "assistant", text: "Tidied up.", state: "complete", checkpoint }} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={onToggleEdits} />));
  await render({ id: "cp1", state: "applied", summary });
  const view = host.querySelector(".assistant-checkpoint")!;
  // One plain line per note, by title (here the file names stand in for titles).
  expect([...view.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Edited plan", "Created new", "Renamed a → b", "Deleted old", "Updated links in index"]);
  expect(view.textContent).toContain("You edited mine while the agent worked");
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Undo changes"]')!.click());
  expect(onToggleEdits).toHaveBeenCalledOnce();
  await render({ id: "cp1", state: "undone", summary, skipped: [["plan.md", "changed since, so it was left as is"]] });
  expect([...host.querySelectorAll(".assistant-checkpoint li")].map((li) => li.textContent)[0]).toBe("Edited plan  undone");
  expect(host.querySelector('button[aria-label="Redo changes"]')).not.toBeNull();
  expect(host.textContent).toContain("Left plan as is: changed since, so it was left as is.");
});

it("links the new title in a retitle summary and leaves the old title as plain history", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  openNote.mockClear();
  const message: ChatMessage = {
    id: "retitle", role: "assistant", text: "Done.", state: "complete",
    checkpoint: { id: "cp", state: "applied", summary: {
      changed: [], created: [], deleted: [], moved: [], yours: [],
      retitled: [{ path: "plan.md", from: "Old title", to: "New title", edited: false }],
    } },
  };
  await act(async () => root.render(<AssistantAnswer message={message} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  const line = host.querySelector(".assistant-checkpoint li")!;
  expect(line.textContent).toBe("Retitled Old title → New title");
  expect([...line.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["New title"]);
  await act(async () => line.querySelector<HTMLButtonElement>("button")!.click());
  expect(openNote).toHaveBeenCalledWith("plan.md");
});

it("shows plain steps while the agent works, naming notes and never quoting commands", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const message: ChatMessage = {
    id: "working", role: "assistant", text: "On it. ", state: "incomplete",
    tools: [
      { id: "r", title: "cat /notes/Plan.md", kind: "read", status: "completed", locations: ["/notes/Plan.md"], at: 7 },
      { id: "x", title: "find . -name '*.md' | xargs grep -l todo", kind: "execute", status: "in_progress", at: 7 },
      { id: "t", title: "thinking", kind: "think", status: "completed", at: 7 },
    ],
  };
  await act(async () => root.render(<AssistantAnswer message={message} running copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} />));
  const lines = [...host.querySelectorAll(".assistant-tool")].map((li) => li.textContent);
  expect(lines).toEqual(["Read Plan", "Running a command"]);
  expect(host.textContent).not.toContain("xargs");
  expect(host.querySelector(".assistant-tool[data-status='in_progress'] [data-spin]")).not.toBeNull();
});
