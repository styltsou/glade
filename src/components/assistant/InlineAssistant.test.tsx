import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { InlineAssistant } from "./InlineAssistant";
import { askAI, type AssistantEvent, type AssistantSnapshot } from "@/lib/assistant";

const transport = vi.hoisted(() => ({ emit: null as null | ((event: AssistantEvent) => void), finish: null as null | ((result: { stopReason: string }) => void) }));
vi.mock("@/store", () => ({ useStore: { getState: () => ({ target: null }) } }));
vi.mock("@/store/assistant", () => ({ useAssistant: { getState: () => ({ setOpen: vi.fn(), agent: "codex" }) } }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));
vi.mock("@/lib/assistant", async (original) => ({
  ...await original<typeof import("@/lib/assistant")>(),
  runAssistant: vi.fn((_id: string, _prompt: string, emit: (event: AssistantEvent) => void) => new Promise((resolve) => { transport.emit = emit; transport.finish = resolve; })),
  stopAssistant: vi.fn(async () => { transport.finish?.({ stopReason: "cancelled" }); }),
}));

let root: Root;
let editor: Editor;
let host: HTMLDivElement;
const source = "Old wording.\n\nUntouched paragraph.";

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => window.setTimeout(() => fn(0), 0));
  vi.stubGlobal("cancelAnimationFrame", window.clearTimeout.bind(window));
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  host = document.createElement("div"); document.body.append(host);
  const content = document.createElement("div"); document.body.append(content);
  editor = new Editor({ element: content, extensions: [StarterKit, Markdown], content: source });
  editor.commands.setTextSelection({ from: 1, to: 13 });
  root = createRoot(host);
  const snapshot = (): AssistantSnapshot => ({ scope: "notes", path: "note.md", title: "Note", content: editor.state.doc.textContent, document: JSON.stringify(editor.state.doc.toJSON()), from: editor.state.selection.from, to: editor.state.selection.to, selected: "Old wording.", editable: true, raw: false, blocked: false });
  await act(async () => { root.render(<InlineAssistant editor={editor} scope="notes" path="note.md" snapshot={snapshot} />); });
  await act(async () => { askAI(editor); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); editor.destroy(); });
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function button(text: string): HTMLButtonElement {
  return [...document.querySelectorAll("button")].find((element) => element.textContent === text)!;
}

it("does not claim the draft came from a particular agent", () => {
  expect(document.querySelector('[aria-label="AI writing draft"]')?.textContent).not.toContain("Codex");
});

it("keeps streamed output outside the note until Keep, then creates one undo step", async () => {
  await act(async () => { button("Shorten").click(); });
  await act(async () => { transport.emit?.({ kind: "text", text: "Clear wording." }); });
  expect(editor.state.doc.textContent).toBe("Old wording.Untouched paragraph.");
  expect(document.querySelector(".assistant-markdown")?.textContent).toContain("Clear wording.");
  await act(async () => { transport.finish?.({ stopReason: "end_turn" }); });
  await act(async () => { button("Keep").click(); });
  expect(editor.state.doc.textContent).toBe("Clear wording.Untouched paragraph.");
  expect(editor.commands.undo()).toBe(true);
  expect(editor.state.doc.textContent).toBe("Old wording.Untouched paragraph.");
});

it("Discard leaves the document untouched and typing makes the proposal stale", async () => {
  await act(async () => { button("Shorten").click(); transport.emit?.({ kind: "text", text: "New text" }); transport.finish?.({ stopReason: "end_turn" }); });
  await act(async () => { editor.commands.insertContentAt(editor.state.doc.content.size - 1, "!"); });
  expect(button("Keep").disabled).toBe(true);
  await act(async () => { button("Discard").click(); });
  expect(editor.state.doc.textContent).toBe("Old wording.Untouched paragraph.!");
});
