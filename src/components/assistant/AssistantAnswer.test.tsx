import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantAnswer } from "./AssistantAnswer";
import type { ChatMessage } from "@/store/assistant";

const openNote = vi.hoisted(() => vi.fn());
vi.mock("@/store", () => ({ useStore: { getState: () => ({ openNote }) } }));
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
