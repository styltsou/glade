import { Channel, invoke } from "@tauri-apps/api/core";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { DOMParser } from "@tiptap/pm/model";
import { useStore } from "@/store";
import { remembered, type AgentId } from "@/lib/assistantAgents";
import { baseName, relativeTo } from "@/lib/paths";

export const ASK_AI_EVENT = "glade:ask-ai";
export const MAX_ASSISTANT_INPUT = 160_000;

export interface AssistantSnapshot {
  scope: string;
  path: string;
  title: string;
  content: string;
  document: string;
  from: number;
  to: number;
  selected: string;
  editable: boolean;
  raw: boolean;
  blocked: boolean;
  /** Set for a PDF: it is sent as its path, with the page in view when its viewer is open. */
  pdf?: { page?: number; pages?: number };
}

export interface AssistantEditor {
  snapshot(): AssistantSnapshot | null;
  preview(text: string, replace: boolean): void;
  /** Replaces the whole note with an edited source as one undo step; false when the note cannot take it now. */
  applySource(source: string): boolean;
}

/** Marks the top-level blocks that differ from `before` for a moment, and brings the first into view. */
export function flashChangedBlocks(editor: Editor, before: Editor["state"]["doc"]): void {
  const after = editor.state.doc;
  let start = 0;
  while (start < before.childCount && start < after.childCount && before.child(start).eq(after.child(start))) start++;
  let endBefore = before.childCount;
  let endAfter = after.childCount;
  while (endBefore > start && endAfter > start && before.child(endBefore - 1).eq(after.child(endAfter - 1))) { endBefore--; endAfter--; }
  // A pure deletion marks the block that now sits where the text was.
  if (endAfter === start && start < after.childCount) endAfter = start + 1;
  const positions: number[] = [];
  after.forEach((_, offset, index) => { if (index >= start && index < endAfter) positions.push(offset); });
  requestAnimationFrame(() => {
    const nodes = positions.map((pos) => editor.view.nodeDOM(pos)).filter((n): n is HTMLElement => n instanceof HTMLElement);
    nodes[0]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    for (const node of nodes) {
      node.classList.add("assistant-flash");
      setTimeout(() => node.classList.remove("assistant-flash"), 1600);
    }
  });
}

const editors = new Set<AssistantEditor>();

export function registerAssistantEditor(editor: AssistantEditor): () => void {
  editors.add(editor);
  return () => { editors.delete(editor); };
}

export function assistantScope(): string {
  const target = useStore.getState().target;
  return target ? `${target.kind}:${target.path}` : "";
}

export function currentAssistantEditor(): AssistantEditor | undefined {
  return assistantEditorFor(useStore.getState().activeNote?.path);
}

export function assistantEditorFor(path: string | undefined): AssistantEditor | undefined {
  const scope = assistantScope();
  return [...editors].find((entry) => {
    const snapshot = entry.snapshot();
    return snapshot?.scope === scope && snapshot.path === path;
  });
}

export function askAI(editor: Editor): void {
  window.dispatchEvent(new CustomEvent(ASK_AI_EVENT, { detail: editor }));
}

export interface AssistantEvent {
  /**
   * `title` is a name the agent gave the session, when it does; `permission` carries a
   * {@link PermissionCard} as JSON, `tool` a {@link ToolUpdate}, and `fs_read` an agent reading a
   * file through Glade (`{ id, path }`), answered with {@link answerRead}.
   */
  kind: "text" | "activity" | "title" | "permission" | "tool" | "fs_read";
  text: string;
}

/** An agent asking before it uses a tool: what it wants to do, and the choices it offers. */
export interface PermissionCard {
  id: string;
  title: string;
  /** ACP's tool kind: read, edit, delete, move, search, execute, fetch, other… */
  kind: string;
  /** A command or path, when the request names one. */
  detail?: string | null;
  locations: string[];
  options: { id: string; name: string; kind: string }[];
}

/** One file a tool call changed. `old` is null for a new file; `large` diffs carry no text. */
export interface ToolDiff { path: string; old?: string | null; new?: string; created?: boolean; deleted?: boolean; large?: boolean }

/** An ACP tool call, or a change to one: only the fields it carries are set. */
export interface ToolUpdate {
  id: string;
  title?: string;
  /** read, edit, delete, move, search, execute, fetch, think, other… */
  kind?: string;
  /** pending, in_progress, completed, failed */
  status?: string;
  locations?: string[];
  /** Shell input when supplied by the adapter; used to describe simple read/search commands. */
  command?: string;
  cwd?: string;
  diffs?: ToolDiff[];
  /** A short excerpt of what it returned, such as a command's output. */
  output?: string;
}

/**
 * Answers an agent's read of `path` (absolute): the body of the note open in an editor, unsaved
 * text included, or null to read the file from disk. The backend adds the frontmatter from disk.
 */
export function answerRead(request: string, path: string): Promise<boolean> {
  const target = useStore.getState().target;
  const relative = target?.kind === "folder" ? relativeTo(target.path, path) : null;
  const editor = [relative, path, baseName(path)].map((candidate) => (candidate ? assistantEditorFor(candidate) : undefined)).find(Boolean);
  const body = editor?.snapshot()?.content ?? null;
  return invoke<boolean>("assistant_fs_reply", { request, content: body });
}

/** Answers a permission request with one of its options, or none to decline. False when it no longer waits. */
export function answerPermission(request: string, option: string | null): Promise<boolean> {
  return invoke<boolean>("assistant_permission", { request, option });
}

export interface AssistantResult { stopReason: string }
export interface AssistantStatus { agent: AgentId; supported: boolean; available: boolean; executable: string | null; reason: string | null }

/**
 * Runs one turn on an agent, which stays warm in this window. `conversation` keeps its session across
 * turns; `next` is the newest message alone, sent when the agent already has the conversation.
 */
export async function runAssistant(
  id: string,
  prompt: string,
  onEvent: (event: AssistantEvent) => void,
  options: { agent: AgentId; conversation?: string; next?: string; mode?: string },
): Promise<AssistantResult> {
  if (prompt.length > MAX_ASSISTANT_INPUT) throw new Error("This conversation is too large. Start a new chat or remove a note attachment.");
  let buffered = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (buffered) { onEvent({ kind: "text", text: buffered }); buffered = ""; }
  }
  const channel = new Channel<AssistantEvent>();
  channel.onmessage = (event) => {
    if (event.kind === "text") { buffered += event.text; timer ??= setTimeout(flush, 32); }
    else { flush(); onEvent(event); }
  };
  try { return await invoke<AssistantResult>("assistant_prompt", { agent: options.agent, id, conversation: options.conversation ?? id, prompt, next: options.next ?? "", mode: options.mode ?? null, onEvent: channel }); }
  finally { flush(); }
}

/** The modes an agent offers (Codex: read-only, workspace access…), once it has a session open. */
export interface AgentModes {
  current: string | null;
  available: { id: string; name: string; description?: string | null }[];
}

/** An agent's modes, or null before it has opened a session in this window or when it has none. */
export async function assistantModes(agent: AgentId): Promise<AgentModes | null> {
  return (await invoke<AgentModes | null>("assistant_modes", { agent })) ?? null;
}

export interface AgentOptionValue { value: string; name: string; description?: string | null }
export interface AgentOption {
  id: string; name: string; category: "model" | "thought_level"; type: "select";
  currentValue: string; options: (AgentOptionValue | { group: string; name: string; options: AgentOptionValue[] })[];
}

/** The models each agent offered last, to show at once while it starts. */
const modelsFound = remembered<Partial<Record<AgentId, AgentOption[]>>>("glade-agent-models-v1", (models) => typeof models === "object" && Object.values(models).every(Array.isArray));
export const lastModels = () => modelsFound.get() ?? {};
const rememberModels = (agent: AgentId, options: AgentOption[]) => { modelsFound.set({ ...lastModels(), [agent]: options }); return options; };

/** What an agent lets you choose, asked without a chat. */
export async function agentModels(agent: AgentId): Promise<AgentOption[]> {
  return rememberModels(agent, await invoke<AgentOption[]>("assistant_agent_options", { provider: agent }));
}

/** What a warm agent lets you choose, or null before it has opened a session in this window. */
export async function assistantSessionOptions(agent: AgentId): Promise<AgentOption[] | null> {
  const options = await invoke<AgentOption[] | null>("assistant_session_options", { agent });
  return options && rememberModels(agent, options);
}

export function setAssistantSessionOption(agent: AgentId, id: string, value: string): Promise<AgentOption[]> {
  return invoke("assistant_set_session_option", { agent, id, value });
}

/** Restore in advertised order (model before effort); never substitute an unavailable choice. */
export async function restoreAgentOptions(options: AgentOption[], wanted: Record<string, string>, set: (id: string, value: string) => Promise<AgentOption[]>): Promise<AgentOption[]> {
  const order = [...options].sort((a, b) => Number(a.category !== "model") - Number(b.category !== "model"));
  for (const id of Object.keys(wanted)) if (!order.some((option) => option.id === id)) throw new Error("A saved model or thinking option is no longer available. Choose another.");
  for (const { id } of order) {
    const value = wanted[id];
    if (value === undefined) continue;
    const option = options.find((item) => item.id === id);
    if (!option || !option.options.flatMap((item) => "options" in item ? item.options : [item]).some((item) => item.value === value)) throw new Error("A saved model or thinking option is no longer available. Choose another.");
    if (option.currentValue !== value) {
      options = await set(id, value);
      if (!options.some((item) => item.id === id && item.currentValue === value)) throw new Error("The agent could not restore the saved model or thinking option. Choose another.");
    }
  }
  return options;
}

/** Starts an agent ahead of the first message. */
export function warmAssistant(agent: AgentId): Promise<boolean> {
  return invoke<boolean>("assistant_warm", { agent });
}

/** Wait for the warm session before loading its modes; the first warm call only starts it. */
export function whenAssistantReady(agent: AgentId, onReady: () => void, onError?: (cause: unknown) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = Date.now() + 120_000;
  async function check() {
    try {
      const ready = await warmAssistant(agent);
      if (stopped) return;
      if (ready) onReady();
      else if (Date.now() < deadline) timer = setTimeout(check, 500);
      else onError?.("The agent took too long to start. Choose an agent or check Settings → AI.");
    } catch (cause) { if (!stopped) onError?.(cause); }
  }
  void check();
  return () => { stopped = true; clearTimeout(timer); };
}

export function forgetConversation(conversation: string): Promise<void> {
  return invoke("assistant_forget", { conversation });
}

export function stopAssistant(id: string): Promise<void> {
  return invoke("assistant_stop", { id });
}

/** Explicit content snapshots, never paths that the agent must open itself. */
export function contextFor(snapshot: AssistantSnapshot): { note: string; path?: string; content?: string; selectedPassage: string; pdf?: true; page?: number; pageCount?: number } {
  // Paths let the agent name files and folders to rename; attached files have none in the notes folder.
  const path = snapshot.path.startsWith("attachment:") ? undefined : snapshot.path;
  // A PDF carries no text: the agent reads it from its path with its own tools.
  if (snapshot.pdf) return { note: snapshot.title, ...(path ? { path } : {}), pdf: true, ...(snapshot.pdf.page ? { page: snapshot.pdf.page, pageCount: snapshot.pdf.pages } : {}), selectedPassage: snapshot.selected };
  return { note: snapshot.title, ...(path ? { path } : {}), content: snapshot.content, selectedPassage: snapshot.selected };
}

export function proposalIsCurrent(base: AssistantSnapshot, current: AssistantSnapshot): boolean {
  return base.scope === current.scope && base.path === current.path &&
    base.content === current.content && base.document === current.document &&
    !current.raw && !current.blocked;
}

/** A single document transaction, isolated from typing on either side in history. */
export function applyAssistantEdit(editor: Editor, base: AssistantSnapshot, markdown: string): boolean {
  editor.view.dispatch(closeHistory(editor.state.tr));
  // Escape raw HTML from generated content. Glade's normal parser remains unchanged.
  const parser = (editor.storage as unknown as { markdown: { parser: { parse(markdown: string, options: { inline: boolean }): string; md: { options: { html: boolean } } } } }).markdown.parser;
  const html = parser.md.options.html;
  parser.md.options.html = false;
  try {
    const container = document.createElement("div");
    container.innerHTML = parser.parse(markdown, { inline: true });
    const content = DOMParser.fromSchema(editor.schema).parseSlice(container, { preserveWhitespace: "full" }).content.toJSON();
    if (!content) return false;
    const applied = editor.chain().focus().insertContentAt({ from: base.from, to: base.to }, content).run();
    editor.view.dispatch(closeHistory(editor.state.tr));
    return applied;
  } finally {
    parser.md.options.html = html;
  }
}
