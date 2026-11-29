import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantAnswer } from "./AssistantAnswer";
import type { ChatMessage } from "@/store/assistant";

const openNote = vi.hoisted(() => vi.fn());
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

it("offers the agent's own choices while it waits, then shows one line per request", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(host);
  const onPermission = vi.fn();
  const options = [{ id: "no", name: "Reject", kind: "reject_once" }, { id: "yes", name: "Allow", kind: "allow_once" }, { id: "always", name: "Always Allow", kind: "allow_always" }];
  const message: ChatMessage = {
    id: "asking", role: "assistant", text: "I'll delete it.", state: "incomplete",
    permissions: [
      { id: "r0", title: "Edit plan.md", kind: "edit", locations: [], options, answer: { name: "Allow", allowed: true } },
      { id: "r1", title: "Delete old.md", kind: "execute", detail: "rm old.md", locations: ["old.md"], options },
    ],
  };
  const render = (running: boolean) => act(async () => root.render(<AssistantAnswer message={message} running={running} copied={false} onCopy={vi.fn()} onToggleEdits={vi.fn()} onPermission={onPermission} />));
  await render(true);
  expect(host.querySelector(".assistant-permission-done")?.textContent).toBe("Allow: Edit plan.md");
  const card = host.querySelector('[aria-label="Approve the agent\'s request"]')!;
  expect(card.textContent).toContain("rm old.md");
  // Allowing first, refusing last, with the agent's own names.
  const buttons = [...card.querySelectorAll("button")];
  expect(buttons.map((b) => b.textContent)).toEqual(["Allow", "Always Allow", "Reject"]);
  await act(async () => buttons[2].click());
  expect(onPermission).toHaveBeenCalledWith("r1", "no");
  // A saved chat can't answer any more.
  await render(false);
  expect([...host.querySelectorAll(".assistant-permission-done")].map((p) => p.textContent)).toEqual(["Allow: Edit plan.md", "Expired: Delete old.md"]);
});

it("places tool calls where they happened, with file links and the changed lines", async () => {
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
  // Text, the read, more text, then both later calls together, then the rest.
  expect([...answer.children].map((el) => el.className)).toEqual(["assistant-markdown", "assistant-tools", "assistant-markdown", "assistant-tools", "assistant-markdown", "assistant-tools", "assistant-answer-actions"]);
  const tools = [...host.querySelectorAll(".assistant-tool")];
  expect(tools.map((t) => t.getAttribute("data-status"))).toEqual(["completed", "completed", "failed", "pending"]);
  expect(tools[3].textContent).toBe("Run rm old.md · not finished");
  expect(tools[1].textContent).toContain("+1 −0");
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
  const summary = { changed: ["plan.md"], created: ["ideas/new.md"], deleted: ["old.md"], moved: [["a.md", "b.md"]] as [string, string][], yours: ["mine.md"] };
  const render = (checkpoint: ChatMessage["checkpoint"]) => act(async () => root.render(<AssistantAnswer message={{ id: "turn", role: "assistant", text: "Tidied up.", state: "complete", checkpoint }} running={false} copied={false} onCopy={vi.fn()} onToggleEdits={onToggleEdits} />));
  await render({ id: "cp1", state: "applied", summary });
  const view = host.querySelector(".assistant-checkpoint")!;
  expect(view.querySelector("summary")?.textContent).toBe("Changed 4 files");
  expect([...view.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["plan.md · edited", "ideas/new.md · created", "old.md · deleted", "b.md moved from a.md · moved"]);
  expect(view.textContent).toContain("You edited mine.md during the answer");
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Undo changes"]')!.click());
  expect(onToggleEdits).toHaveBeenCalledOnce();
  await render({ id: "cp1", state: "undone", summary, skipped: [["plan.md", "changed since, so it was left as is"]] });
  expect(host.querySelector(".assistant-checkpoint summary")?.textContent).toBe("Undid changes to 4 files");
  expect(host.querySelector('button[aria-label="Redo changes"]')).not.toBeNull();
  expect(host.textContent).toContain("Left plan.md as is: changed since, so it was left as is.");
});
