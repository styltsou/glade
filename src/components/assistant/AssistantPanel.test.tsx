import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Editor } from "@tiptap/react";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "@/store";
import { useAssistant } from "@/store/assistant";
import { TooltipProvider } from "@/components/ui/tooltip";
import AssistantPanel from "./AssistantPanel";
import { composerReferences } from "./composerMentions";
import { notifyNoteMove } from "@/lib/noteMoves";
import { registerPdfReader } from "@/lib/pdfContext";
import { getAgents } from "@/lib/assistantAgents";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("@/components/SettingsDialog", () => ({ openAISettings: vi.fn() }));

it("keeps progress visible after streamed text and completed steps, and lets the model picker open", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockImplementation(async (command) => {
    switch (command) {
      case "assistant_status": return { agent: "codex", available: true, supported: true };
      case "assistant_agents": return [{ id: "codex", installed: true, supported: true, auth: "signed-in" }];
      case "assistant_warm": return true;
      case "assistant_session_options": return [{ id: "model", category: "model", currentValue: "luna", options: [{ value: "luna", name: "Luna" }] }];
      case "assistant_chats_list": return [];
      default: return null;
    }
  });
  const scope = "folder:/panel-test";
  useStore.setState({ target: { kind: "folder", path: "/panel-test" }, entries: [], activeNote: null });
  const message = { id: "answer", role: "assistant" as const, text: "I found the plan.", state: "incomplete" as const, tools: [{ id: "command", kind: "execute", status: "completed", at: 21 }] };
  useAssistant.setState({ chats: { [scope]: { id: "chat", messages: [message] } }, runs: { [scope]: { id: "answer", conversation: "chat", activity: "Working…" } }, optionDefaults: {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><AssistantPanel scope={scope} /></TooltipProvider>));
    expect(host.textContent).toContain("I found the plan.");
    expect(host.textContent).toContain("Ran a command");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Working…");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Select model and effort"]')!.click());
    expect(document.body.textContent).toContain("Change model or effort after this response finishes");
    expect(document.querySelector<HTMLButtonElement>('[role="option"]')?.disabled).toBe(true);
    expect(invoke).not.toHaveBeenCalledWith("assistant_stop", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("assistant_set_session_option", expect.anything());
    await act(async () => useAssistant.setState({ runs: { [scope]: { id: "answer", conversation: "chat", activity: "Finishing up…" } } }));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Finishing up…");
    await act(async () => useAssistant.setState({ runs: {} }));
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector('[aria-label="Send message"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount()); host.remove();
    useAssistant.setState({ chats: {}, runs: {} });
    useStore.setState({ target: null });
    vi.unstubAllGlobals();
  }
});

it("queues a follow-up without stopping the run and lets the user edit or remove it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockImplementation(async (command) => {
    switch (command) {
      case "assistant_status": return { agent: "codex", available: true, supported: true };
      case "assistant_agents": return [{ id: "codex", installed: true, supported: true, auth: "signed-in" }];
      case "assistant_warm": return true;
      case "assistant_session_options": return [];
      case "assistant_chats_list": return [];
      default: return null;
    }
  });
  const scope = "folder:/queue-test";
  useStore.setState({ target: { kind: "folder", path: "/queue-test" }, entries: [], activeNote: null });
  useAssistant.setState({ chats: { [scope]: { id: "chat", messages: [{ id: "answer", role: "assistant", text: "Working", state: "incomplete" }] } }, runs: { [scope]: { id: "answer", conversation: "chat", activity: "Working…" } }, optionDefaults: {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const type = (input: HTMLTextAreaElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(async () => root.render(<TooltipProvider><AssistantPanel scope={scope} /></TooltipProvider>));
    const composer = (host.querySelector('[aria-label="Message assistant"]') as HTMLElement & { editor: Editor }).editor;
    await act(async () => { composer.commands.insertContent("Follow up"); });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Queue message"]')!.click());
    expect(useAssistant.getState().chats[scope].queue?.[0].text).toBe("Follow up");
    expect(useAssistant.getState().runs[scope]?.id).toBe("answer");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Edit queued message 1"]')!.click());
    expect(useAssistant.getState().chats[scope].queuePaused).toBe(true);
    await act(async () => type(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit queued message 1"]')!, "Revised"));
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Save")!.click());
    expect(useAssistant.getState().chats[scope].queue?.[0].text).toBe("Revised");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove queued message 1"]')!.click());
    expect(useAssistant.getState().chats[scope].queue).toEqual([]);
  } finally {
    await act(async () => root.unmount()); host.remove();
    useAssistant.setState({ chats: {}, runs: {} });
    useStore.setState({ target: null });
    vi.unstubAllGlobals();
  }
});

it("keeps a note mention in the sentence and sends its context", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => new DOMRect();
  vi.mocked(invoke).mockImplementation(async (command) => {
    switch (command) {
      case "assistant_status": return { agent: "codex", available: true, supported: true };
      case "assistant_agents": return [{ id: "codex", installed: true, supported: true, auth: "signed-in" }];
      case "assistant_warm": return true;
      case "assistant_session_options": case "assistant_chats_list": return [];
      case "read_note": return { title: "Plan", body: "Note body" };
      default: return null;
    }
  });
  const scope = "folder:/mention-test";
  useStore.setState({ target: { kind: "folder", path: "/mention-test" }, entries: [{ path: "plan.md", name: "Plan", is_dir: false, children: [], modified: null }] as never, activeNote: null });
  useAssistant.setState({ chats: { [scope]: { id: "chat", messages: [{ id: "answer", role: "assistant", text: "Working", state: "incomplete" }] } }, runs: { [scope]: { id: "answer", conversation: "chat", activity: "Working…" } }, optionDefaults: {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><AssistantPanel scope={scope} /></TooltipProvider>));
    const composer = (host.querySelector('[aria-label="Message assistant"]') as HTMLElement & { editor: Editor }).editor;
    await act(async () => { composer.commands.insertContent("Compare @pl with this"); composer.commands.setTextSelection(12); });
    const option = host.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option?.textContent).toContain("Plan");
    await act(async () => option!.click());
    expect(host.querySelector("[data-composer-mention]")?.textContent).toBe("@Plan");
    expect(composer.getText()).toBe("Compare @Plan with this");
    expect(host.querySelector(".assistant-context-pill")).toBeNull();
    await act(async () => {
      useStore.setState({ entries: [{ path: "renamed.md", name: "Plan", is_dir: false, children: [], modified: null }] as never });
      notifyNoteMove({ scope, from: "plan.md", to: "renamed.md" });
    });
    expect(composerReferences(composer)[0].path).toBe("renamed.md");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Queue message"]')!.click());
    const queued = useAssistant.getState().chats[scope].queue![0];
    expect(queued.text).toBe("Compare @Plan with this");
    expect(queued.context.map((note) => [note.path, note.content])).toEqual([["renamed.md", "Note body"]]);
    await act(async () => { composer.commands.insertContent({ type: "composerMention", attrs: { path: "plan.md", label: "Plan", folder: false } }); });
    expect(composerReferences(composer)).toHaveLength(1);
    await act(async () => { composer.commands.deleteRange({ from: 1, to: 2 }); });
    expect(composerReferences(composer)).toEqual([]);
  } finally {
    await act(async () => root.unmount()); host.remove();
    useAssistant.setState({ chats: {}, runs: {} }); useStore.setState({ target: null, entries: [] }); vi.unstubAllGlobals();
  }
});

it("attaches the focused PDF like the current note, and sends mentioned PDFs as paths", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
  if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => new DOMRect();
  vi.mocked(invoke).mockImplementation(async (command) => {
    switch (command) {
      case "assistant_status": return { agent: "codex", available: true, supported: true };
      case "assistant_agents": return [{ id: "codex", installed: true, supported: true, auth: "signed-in" }];
      case "assistant_warm": return true;
      case "assistant_session_options": case "assistant_chats_list": return [];
      default: return null;
    }
  });
  const scope = "folder:/pdf-test";
  useStore.setState({
    target: { kind: "folder", path: "/pdf-test" },
    entries: [
      { path: "papers/Paper.pdf", name: "Paper.pdf", is_dir: false, children: [], modified: null },
      { path: "papers/Survey.pdf", name: "Survey.pdf", is_dir: false, children: [], modified: null },
    ] as never,
    activeNote: null,
  });
  await useStore.getState().openNote("papers/Paper.pdf");
  const unregister = registerPdfReader({ path: "papers/Paper.pdf", place: () => ({ page: 3, pages: 12 }), selected: async () => "Key sentence" });
  useAssistant.setState({ chats: { [scope]: { id: "chat", messages: [{ id: "answer", role: "assistant", text: "Working", state: "incomplete" }] } }, runs: { [scope]: { id: "answer", conversation: "chat", activity: "Working…" } }, optionDefaults: {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><AssistantPanel scope={scope} /></TooltipProvider>));
    expect(host.querySelector(".assistant-context-pill")?.textContent).toBe("Paper.pdf");
    const composer = (host.querySelector('[aria-label="Message assistant"]') as HTMLElement & { editor: Editor }).editor;
    await act(async () => { composer.commands.insertContent("Compare with @Sur"); });
    const option = host.querySelector<HTMLButtonElement>('[role="option"]');
    expect(option?.textContent).toContain("Survey.pdf");
    await act(async () => option!.click());
    vi.mocked(invoke).mockClear();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Queue message"]')!.click());
    const queued = useAssistant.getState().chats[scope].queue![0];
    expect(queued.context.map((item) => [item.path, item.content, item.selected, item.pdf])).toEqual([
      ["papers/Paper.pdf", "", "Key sentence", { page: 3, pages: 12 }],
      ["papers/Survey.pdf", "", "", {}],
    ]);
    expect(queued.labels).toEqual(["Paper.pdf", "Survey.pdf"]);
    expect(invoke).not.toHaveBeenCalledWith("read_note", expect.anything());
    // Removing it offers it back, named as a PDF.
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove Paper.pdf from context"]')!.click());
    expect(host.querySelector('[aria-label="Add current PDF"]')).not.toBeNull();
  } finally {
    unregister();
    await act(async () => root.unmount()); host.remove();
    useAssistant.setState({ chats: {}, runs: {} }); useStore.setState({ target: null, entries: [] }); vi.unstubAllGlobals();
  }
});

it("goes on with another connected agent's model, and new chats start there", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  const options = (...names: string[]) => [{ id: "model", name: "Model", category: "model", type: "select", currentValue: names[0], options: names.map((name) => ({ value: name, name })) }];
  const offered: Record<string, ReturnType<typeof options>> = { codex: options("Luna"), claude: options("Opus", "Sonnet") };
  let last = "codex";
  vi.mocked(invoke).mockReset().mockImplementation(async (command, raw) => {
    const args = raw as { agent: string; provider: string; value: string };
    switch (command) {
      case "assistant_status": return { agent: args.agent, available: true, supported: true };
      case "assistant_agents": return ["codex", "claude"].map((id) => ({ id, runtime: `/bin/${id}`, installed: true, supported: true, auth: "signed-in" }));
      case "assistant_get_config": return { agent: last, runtimes: {} };
      case "assistant_set_default_agent": last = args.agent; return null;
      case "assistant_warm": return true;
      case "assistant_agent_options": return offered[args.provider];
      case "assistant_session_options": return offered[args.agent];
      case "assistant_set_session_option": return offered[args.agent] = [{ ...offered[args.agent][0], currentValue: args.value }];
      case "assistant_chats_list": return [];
      default: return null;
    }
  });
  await getAgents(true);
  const scope = "folder:/switch-test";
  useStore.setState({ target: { kind: "folder", path: "/switch-test" }, entries: [], activeNote: null });
  useAssistant.setState({ chats: { [scope]: { id: "chat", agent: "codex", messages: [{ id: "answer", role: "assistant", text: "Hello", state: "complete" }] } }, runs: {}, optionDefaults: {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const picker = () => host.querySelector<HTMLButtonElement>('[aria-label="Select model and effort"]')!;
  try {
    await act(async () => root.render(<TooltipProvider><AssistantPanel scope={scope} /></TooltipProvider>));
    expect(picker().textContent).toBe("Luna");
    await act(async () => picker().click());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((option) => option.textContent === "Sonnet")!.click());
    expect(picker().textContent).toBe("Sonnet");
    expect(useAssistant.getState().agent).toBe("claude");
    expect(useAssistant.getState().chats[scope]).toMatchObject({ id: "chat", agent: "claude", messages: [{ text: "Hello" }] });
    expect(invoke).toHaveBeenCalledWith("assistant_warm", { agent: "claude" });
    expect(invoke).toHaveBeenCalledWith("assistant_set_session_option", { agent: "claude", id: "model", value: "Sonnet" });
    expect(last).toBe("claude");

    await act(async () => useAssistant.getState().newChat(scope));
    expect(useAssistant.getState().agent).toBe("claude");
    expect(picker().textContent).toBe("Sonnet");
  } finally {
    await act(async () => root.unmount()); host.remove();
    useAssistant.setState({ chats: {}, runs: {}, optionDefaults: {} }); useStore.setState({ target: null }); vi.unstubAllGlobals();
  }
});
