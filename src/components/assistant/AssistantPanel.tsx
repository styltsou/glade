import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { ComposerLimit, ComposerMention, composerQuery, composerReferences } from "./composerMentions";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ArrowUp, Check, ChevronDown, FileText, FileType, Glasses, ListChecks, PenLine, TextAlignStart, Paperclip, Plus, Square, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { chatTitle, useAssistant, useAssistantWidth, type QueuedFollowup } from "@/store/assistant";
import { KindIcon } from "@/components/KindIcon";
import { useStore } from "@/store";
import { assistantEditorFor, assistantModes, assistantSessionOptions, currentAssistantEditor, lastModels, restoreAgentOptions, setAssistantSessionOption, whenAssistantReady, type AgentModes, type AgentOption, type AssistantSnapshot, type AssistantStatus } from "@/lib/assistant";
import { Button } from "@/components/ui/button";
import { InlineSeparator } from "@/components/ui/separator";
import { Tip, TruncatedTip } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ModelPicker } from "./ModelPicker";
import type { NoteData } from "@/types";
import { AGENT_NAMES, AGENTS_CHANGED, describeAgent, describeMode, defaultAgent, getAgents, lastAgents, lastDefaultAgent, refreshRegistry, setDefaultAgent, type AgentId, type AgentInfo } from "@/lib/assistantAgents";
import { AssistantAnswer, PermissionRequest } from "@/components/assistant/AssistantAnswer";
import { ChatsButton, ChatsDrawer } from "@/components/assistant/ChatHistory";
import { useNoteLookup } from "@/components/assistant/useNoteLookup";
import { MAX_FOLDER_NOTES, mentionTargets, notesInFolder, rankMentions, type MentionTarget } from "@/lib/assistantMentions";
import { onNoteMove } from "@/lib/noteMoves";
import { relocatePath } from "@/lib/fileChanges";
import type { ChatReference } from "@/lib/assistantReferences";
import { SingleFileNotice } from "@/components/assistant/SingleFileNotice";
import { focusedPath } from "@/lib/tabs";
import { isPdfPath } from "@/lib/paths";
import { isListed } from "@/lib/shownFiles";
import { pdfSnapshot, pdfTitle } from "@/lib/pdfContext";

const STARTERS = [
  { text: "Summarize this note", icon: TextAlignStart },
  { text: "What could be clearer?", icon: Glasses },
  { text: "Develop this idea", icon: PenLine },
  { text: "Suggest next steps", icon: ListChecks },
];

export default function AssistantPanel({ scope }: { scope: string }) {
  const width = useAssistantWidth();
  const messages = useAssistant((s) => s.chats[scope]?.messages);
  const chat = useAssistant((s) => s.chats[scope]);
  const run = useAssistant((s) => s.runs[scope]);
  const activeNote = useStore((s) => s.activeNote);
  // A focused PDF is the current item, as a focused note is.
  const activePdf = useStore((s) => { const path = focusedPath(s.tabsState); return !s.activeNote && path && isPdfPath(path) ? path : null; });
  const current = activeNote
    ? { path: activeNote.path, title: activeNote.title || activeNote.path, pdf: false }
    : activePdf ? { path: activePdf, title: pdfTitle(activePdf), pdf: true } : null;
  const singleFile = useStore((s) => s.target?.kind === "file");
  const entries = useStore((s) => s.entries);
  const showPdfs = useStore((s) => s.showPdfs);
  const noteCache = useStore((s) => s.noteCache);
  const [prompt, setPrompt] = useState("");
  const [includeNote, setIncludeNote] = useState(true);
  const [query, setQuery] = useState<{ query: string; from: number; to: number } | null>(null);
  const [files, setFiles] = useState<{ name: string; content: string }[]>([]);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  // The agent's own modes, known once it has opened a session; the choice is kept per agent.
  const [agentModes, setAgentModes] = useState<AgentModes | null>(null);
  const knownModes = useRef<Partial<Record<AgentId, AgentModes>>>({});
  const [agentOptions, setAgentOptions] = useState<AgentOption[]>([]);
  const [settingOption, setSettingOption] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const optionRequest = useRef(0);
  // A chat goes on with its own agent, a new one starts with the one last picked. Agents stay warm side by side.
  const [newChatAgent, setNewChatAgent] = useState(lastDefaultAgent);
  const savedAgent = chat?.agent === "gemini" ? "antigravity" : chat?.agent;
  const unknownAgent = !!savedAgent && !(savedAgent in AGENT_NAMES);
  const agent = savedAgent && !unknownAgent ? savedAgent as AgentId : newChatAgent;
  const chosenMode = useAssistant((s) => (agent ? s.modes[agent] : undefined));
  const defaults = useAssistant((s) => (agent ? s.optionDefaults[agent] : undefined));
  // What it offered last, with this chat's choices, while it starts.
  const shownOptions = agentOptions.length || !agent ? agentOptions
    : (lastModels()[agent] ?? []).map((option) => ({ ...option, currentValue: (chat?.agentOptions?.[agent] ?? defaults)?.[option.id] ?? option.currentValue }));
  // Another agent has other modes: ask again (they arrive once its session is open).
  useEffect(() => {
    optionRequest.current++;
    useAssistant.getState().setAgent(agent);
    setAgentOptions([]);
    setAgentModes(agent && knownModes.current[agent] || null);
    setStatus(null);
    void checkStatus();
  }, [agent]);
  const loadModes = () => {
    if (!agent) return;
    const request = optionRequest.current;
    void assistantModes(agent).then((modes) => {
      if (modes) knownModes.current[agent] = modes;
      if (alive.current && request === optionRequest.current) setAgentModes(modes);
    }).catch(() => {});
  };
  async function chooseOption(id: string, value: string) {
    if (!agent || useAssistant.getState().runs[scope]) return;
    const request = ++optionRequest.current;
    setSettingOption(true);
    try { const options = await setAssistantSessionOption(agent, id, value); if (alive.current && request === optionRequest.current) { setAgentOptions(options); setRestoreError(""); useAssistant.getState().setChatOptions(scope, agent, Object.fromEntries(options.map((option) => [option.id, option.currentValue]))); } }
    catch (cause) { if (alive.current && request === optionRequest.current) setError(String(cause)); }
    finally { if (alive.current && request === optionRequest.current) setSettingOption(false); }
  }
  const [readyAgents, setReadyAgents] = useState<AgentInfo[] | null>(() => lastAgents()?.filter((agent) => describeAgent(agent).ready) ?? null);
  const [pickerDismissed, setPickerDismissed] = useState(false);
  const [chatsOpen, setChatsOpen] = useState(false);
  const lookup = useNoteLookup();
  const chatName = useAssistant((s) => s.chats[scope]?.title);
  const heading = chatName || (messages?.length ? chatTitle(messages) : "New chat");
  const [selectedMention, setSelectedMention] = useState(0);
  const reduceMotion = useReducedMotion();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyHandler = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const composer = useEditor({
    extensions: [StarterKit.configure({ heading: false, blockquote: false, bulletList: false, orderedList: false, codeBlock: false, horizontalRule: false, bold: false, italic: false, strike: false, code: false, link: false, underline: false }), ComposerMention, ComposerLimit],
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      attributes: { class: "assistant-composer-input", role: "textbox", "aria-label": "Message assistant", "aria-multiline": "true", "aria-autocomplete": "list", "data-placeholder": "Ask, write, or explore" },
      handleKeyDown: (_view, event) => keyHandler.current(event),
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData("text/plain");
        if (text === undefined) return false;
        event.preventDefault();
        view.dispatch(view.state.tr.insertText(text));
        return true;
      },
    },
    onUpdate: ({ editor }) => { setPrompt(editor.getText({ blockSeparator: "\n" })); setQuery(composerQuery(editor)); setPickerDismissed(false); setSelectedMention(0); },
    onSelectionUpdate: ({ editor }) => { setQuery(composerQuery(editor)); setPickerDismissed(false); setSelectedMention(0); },
  });
  const following = useRef(true);
  const alive = useRef(true);
  const match = query;
  const targets = useMemo(() => mentionTargets(entries), [entries]);
  const targetByPath = useMemo(() => new Map(targets.map((t) => [t.path, t])), [targets]);
  const pickerOpen = !!match && !pickerDismissed;
  const waitingPermission = run ? messages?.find((m) => m.id === run.id)?.permissions?.find((card) => !card.answer) : undefined;
  const candidates = match && !pickerDismissed ? rankMentions(targets, match.query, (t) => !t.isDir && !isListed(t.path, showPdfs)) : [];
  const titleOf = (path: string) => noteCache[path]?.title || targetByPath.get(path)?.name || path.split("/").pop()?.replace(/\.md$/, "") || path;

  useEffect(() => {
    if (!composer) return;
    const element = composer.view.dom;
    element.setAttribute("aria-expanded", String(pickerOpen));
    if (pickerOpen) element.setAttribute("aria-controls", "assistant-note-options");
    else element.removeAttribute("aria-controls");
    if (pickerOpen && candidates.length) element.setAttribute("aria-activedescendant", `assistant-note-${selectedMention}`);
    else element.removeAttribute("aria-activedescendant");
  }, [composer, pickerOpen, candidates.length, selectedMention]);

  function attachMention(target: MentionTarget) {
    if (!composer || !query) return;
    const label = titleOf(target.path);
    const next = composer.state.doc.textBetween(query.to, Math.min(query.to + 1, composer.state.doc.content.size), "\n", "\ufffc");
    const consumeSpace = next === " ";
    const addSpace = !next || consumeSpace || !/^[\s.,!?;:)}\]]$/.test(next);
    composer.chain().focus().insertContentAt({ from: query.from, to: query.to + Number(consumeSpace) }, [
      { type: "composerMention", attrs: { path: target.path, label, folder: target.isDir } },
      ...(addSpace ? [{ type: "text", text: " " }] : []),
    ]).run();
    setQuery(null);
    setSelectedMention(0);
  }

  async function attachFiles() {
    try {
      const selected = await invoke<{ name: string; content: string }[]>("assistant_pick_files");
      if (alive.current) setFiles((current) => [...current, ...selected].slice(0, 8));
    } catch (cause) { setError(String(cause)); }
  }

  async function loadAgents(refresh = false) {
    try {
      const found = await getAgents(refresh);
      const first = await defaultAgent();
      if (!alive.current) return;
      setReadyAgents(found.filter((agent) => describeAgent(agent).ready));
      setNewChatAgent(first);
    } catch (cause) { setError(String(cause)); }
  }

  async function checkStatus() {
    if (!agent) return;
    try {
      const found = await invoke<AssistantStatus>("assistant_status", { agent });
      if (alive.current && shown.current === agent) setStatus(found);
    } catch (cause) { setError(String(cause)); }
  }
  const shown = useRef(agent);
  shown.current = agent;

  useEffect(() => {
    alive.current = true;
    void loadAgents();
    // Also keeps the agents Glade installed up to date.
    void refreshRegistry().catch(() => { /* offline: tried again next time */ });
    return () => { alive.current = false; };
  }, []);

  // One may have been installed, signed in to or given another runtime in Settings.
  useEffect(() => {
    let stopWarming: (() => void) | undefined;
    const refresh = () => { void checkStatus(); void loadAgents(); stopWarming?.(); stopWarming = agent && !unknownAgent ? whenAssistantReady(agent, loadModes) : undefined; };
    window.addEventListener(AGENTS_CHANGED, refresh);
    return () => { stopWarming?.(); window.removeEventListener(AGENTS_CHANGED, refresh); };
  }, [agent, unknownAgent]);

  useEffect(() => { void useAssistant.getState().loadScope(scope); setChatsOpen(false); }, [scope]);

  // Start the chat's agent and restore its options before a message may be sent. A missing option is
  // surfaced instead of silently using a potentially more expensive model.
  useEffect(() => {
    if (!agent) return;
    let cancelled = false;
    const request = ++optionRequest.current;
    const current = () => !cancelled && request === optionRequest.current;
    setSettingOption(true);
    setRestoreError("");
    if (unknownAgent) { setRestoreError("This chat's saved agent is no longer available. Choose an agent."); setSettingOption(false); return; }
    const stop = whenAssistantReady(agent, () => { void (async () => {
      loadModes();
      try {
        let options = await assistantSessionOptions(agent) ?? [];
        if (current()) setAgentOptions(options);
        const wanted = chat?.agentOptions?.[agent] ?? useAssistant.getState().optionDefaults[agent] ?? {};
        options = await restoreAgentOptions(options, wanted, async (id, value) => {
          if (cancelled) throw new Error("Chat changed");
          return setAssistantSessionOption(agent, id, value);
        });
        if (current()) setAgentOptions(options);
      } catch (cause) { if (current()) setRestoreError(String(cause)); }
      finally { if (current()) setSettingOption(false); }
    })(); }, (cause) => { if (!cancelled) { setRestoreError(String(cause)); setSettingOption(false); } });
    return () => { cancelled = true; stop(); };
  }, [scope, chat?.id, agent, unknownAgent]);

  useEffect(() => onNoteMove((move) => {
    if (move.scope !== scope || !composer) return;
    let transaction = composer.state.tr;
    composer.state.doc.descendants((node, pos) => {
      if (node.type.name !== "composerMention") return;
      const path = relocatePath(node.attrs.path, move.from, move.to);
      if (path !== node.attrs.path) transaction = transaction.setNodeMarkup(pos, undefined, { ...node.attrs, path });
    });
    if (transaction.docChanged) composer.view.dispatch(transaction);
  }), [scope, composer]);

  useEffect(() => {
    if (following.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, run?.activity]);

  /** `preset` sends a ready-made message (a starter) and leaves any draft in the box alone. */
  async function send(preset?: string) {
    const text = preset ?? prompt;
    if (!text.trim() || preparing || settingOption || restoreError) return;
    const startChatId = useAssistant.getState().chats[scope]?.id;
    const queuedFor = useAssistant.getState().runs[scope] ? startChatId : undefined;
    setPreparing(true);
    setError("");
    try {
      const context: AssistantSnapshot[] = [];
      const currentNote = currentAssistantEditor()?.snapshot();
      if (includeNote && currentNote) context.push(currentNote);
      else if (includeNote && activePdf) context.push(await pdfSnapshot(scope, activePdf));
      const labels = context.map((n) => n.title);
      const references: ChatReference[] = context.map((n) => ({ path: n.path, title: n.title }));
      // Notes reached through a folder are titled by their path so the agent sees where they sit.
      const queued = new Map<string, string | undefined>();
      const seenReferences = new Set(references.map((reference) => reference.path));
      for (const reference of preset === undefined ? composerReferences(composer) : []) {
        const path = reference.path;
        const target = targetByPath.get(path);
        if (!target) throw new Error(`“${reference.label}” is no longer available. Remove the mention or restore the note.`);
        if (seenReferences.has(path)) continue;
        seenReferences.add(path);
        references.push({ path, title: titleOf(path), folder: target?.isDir });
        if (!target?.isDir) { queued.set(path, undefined); labels.push(titleOf(path)); continue; }
        const notes = notesInFolder(targets, path).filter((note) => !isPdfPath(note.path));
        if (notes.length > MAX_FOLDER_NOTES) throw new Error(`“${target.name}” has ${notes.length} notes. Mention up to ${MAX_FOLDER_NOTES} at once: pick a subfolder or specific notes.`);
        for (const note of notes) if (!queued.has(note.path)) queued.set(note.path, note.path.replace(/\.md$/, ""));
        labels.push(`${target.name}/`);
      }
      const additional = await Promise.all([...queued].filter(([path]) => !context.some((n) => n.path === path)).map(async ([path, title]) => {
        if (isPdfPath(path)) return pdfSnapshot(scope, path, title ?? titleOf(path));
        const mounted = assistantEditorFor(path)?.snapshot();
        if (mounted) return title ? { ...mounted, title } : mounted;
        const note = await invoke<NoteData>("read_note", { path });
        return { scope, path, title: title ?? note.title, content: note.body, selected: "", document: "", from: 0, to: 0, editable: false, raw: false, blocked: false } satisfies AssistantSnapshot;
      }));
      if (!alive.current) return;
      labels.push(...files.map((file) => file.name));
      references.push(...files.map((file) => ({ path: `attachment:${file.name}`, title: file.name, external: true })));
      for (const file of files) additional.push({ scope, path: `attachment:${file.name}`, title: file.name, content: file.content, selected: "", document: "", from: 0, to: 0, editable: false, raw: false, blocked: false });
      const state = useAssistant.getState();
      if (startChatId && state.chats[scope]?.id !== startChatId) throw new Error("The chat changed. Your draft is still here.");
      const queueChat = queuedFor ?? (state.runs[scope] ? state.chats[scope]?.id : undefined);
      if (queueChat && !state.queueFollowup(scope, queueChat, text, [...context, ...additional], labels, references)) {
        throw new Error("This chat changed or its queue is full. Your draft is still here.");
      }
      if (preset === undefined) composer?.commands.clearContent();
      setFiles([]);
      following.current = true;
      if (agent && agentOptions.length) useAssistant.getState().setChatOptions(scope, agent, Object.fromEntries(agentOptions.map((option) => [option.id, option.currentValue])));
      if (!queueChat) void state.send(scope, text, [...context, ...additional], labels, references);
    } catch (cause) { setError(String(cause)); }
    finally { if (alive.current) setPreparing(false); }
  }

  keyHandler.current = (event) => {
    if (event.isComposing) return false;
    if (pickerOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setSelectedMention((i) => (i + (event.key === "ArrowDown" ? 1 : candidates.length - 1)) % Math.max(1, candidates.length)); return true; }
      if (event.key === "Escape") { event.preventDefault(); setPickerDismissed(true); return true; }
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (candidates[selectedMention]) attachMention(candidates[selectedMention]); return true; }
    }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); return true; }
    return false;
  };

  return (
    <aside ref={panelRef} data-assistant className="assistant-panel sidebar-motion absolute right-0 top-0 bottom-0 flex min-h-0 flex-col bg-sidebar text-sidebar-foreground" style={{ width: `var(--assistant-live-width, ${width}px)` }} aria-label="AI assistant">
      <header className="flex h-10 shrink-0 items-center gap-2 pl-4 pr-2">
        {/* One header names what the panel shows: the open chat, or the list of chats. */}
        <TruncatedTip label={heading} align="start"><h2 className="assistant-panel-title">{chatsOpen ? "Chats" : heading}</h2></TruncatedTip>
        <div className="ml-auto flex items-center gap-0.5">
          <ChatsButton open={chatsOpen} onToggle={() => setChatsOpen((o) => !o)} />
          <Tip label="New chat"><button type="button" className="assistant-icon" aria-label="New chat" onClick={() => { useAssistant.getState().newChat(scope); setChatsOpen(false); setError(""); }}><Plus className="size-4" /></button></Tip>
        </div>
      </header>
      <ChatsDrawer scope={scope} open={chatsOpen} onClose={() => setChatsOpen(false)} />
      <div ref={listRef} className="min-h-0 flex-1 overflow-auto px-4 py-5" onScroll={(e) => { const el = e.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        <div className="space-y-6">
          {messages?.map((message) => message.role === "user"
            ? <article key={message.id} className="assistant-user-message">
              {message.context?.length ? <div className="assistant-user-context">{message.context.map((title, i) => {
                const reference = message.references?.[i];
                const folder = reference?.folder ?? title.endsWith("/");
                const label = reference && !reference.external ? titleOf(reference.path) : title.replace(/\/$/, "");
                const gone = !!reference && !reference.external && !lookup(reference.path).exists;
                return <span key={i} className="assistant-user-context-item">
                  <KindIcon kind={folder ? "folder" : reference && !reference.external && isPdfPath(reference.path) ? "pdf" : "note"} className="size-3 shrink-0" richClassName="size-3.5" />
                  {gone
                    ? <Tip label={`${folder ? "This folder" : "This note"} is no longer in the folder`}><span className="assistant-ref-missing truncate">{reference.title || label}</span></Tip>
                    : reference && !reference.external
                    ? <Tip label={reference.path}><button type="button" className="assistant-edit-note truncate" onClick={() => folder ? useStore.getState().setCurrentFolder(reference.path) : void useStore.getState().openNote(reference.path)}>{label}</button></Tip>
                    : <TruncatedTip label={label}><span className="truncate">{label}</span></TruncatedTip>}
                </span>;
              })}</div> : null}
              <p className="whitespace-pre-wrap break-words">{message.text}</p>
            </article>
            : <AssistantAnswer key={message.id} message={message} running={run?.id === message.id} copied={copied === message.id}
                onCopy={(text) => void writeText(text).then(() => setCopied(message.id)).catch((cause) => setError(String(cause)))}
                onToggleEdits={() => void useAssistant.getState().toggleEdits(scope, message.id)}
                onToggleNote={(path) => void useAssistant.getState().toggleCheckpointNote(scope, message.id, path)}
                undoDisabled={!!run}
                onApprove={(decision) => useAssistant.getState().answerApproval(scope, message.id, decision)}
                permissionsInComposer
                onPermission={(request, option) => useAssistant.getState().answerPermission(scope, message.id, request, option)} />)}
          {run && <RunStatus key={run.id} activity={run.activity} />}
        </div>
      </div>
      {!messages?.length && <div className="assistant-starters" aria-label="Example prompts">
        {STARTERS.map(({ text: starter, icon: Icon }) => { const text = current?.pdf && includeNote ? starter.replace("this note", "this PDF") : starter; return <button key={starter} type="button" className="assistant-starter" onClick={() => void send(text)}><Icon className="assistant-starter-icon" aria-hidden />{text}</button>; })}
      </div>}
      <SingleFileNotice visible={singleFile} />
      {!!chat?.queue?.length && <QueuedMessages key={chat.id} scope={scope} items={chat.queue} paused={!!chat.queuePaused || !run} running={!!run} canResume={!settingOption && !restoreError && !!status?.available} />}
      {waitingPermission && run ? <div className="assistant-compose-area shrink-0">
        <PermissionRequest card={waitingPermission} running onAnswer={(option) => useAssistant.getState().answerPermission(scope, run.id, waitingPermission.id, option)} />
        <Button type="button" variant="ghost" size="sm" onClick={() => void useAssistant.getState().stop(scope).catch((cause) => setError(String(cause)))}>Stop response</Button>
        {error && <p role="alert" className="text-xs text-destructive whitespace-pre-wrap">{error}</p>}
      </div> : <form className="assistant-compose-area relative shrink-0" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {(restoreError || error) && <p role="alert" className="mb-2 text-xs text-destructive whitespace-pre-wrap">{restoreError || error}</p>}
        <div className="assistant-composer-stack">
        <AnimatePresence initial={false}>
          {pickerOpen && <motion.div key="note-picker" className="assistant-attachment-tray"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, clipPath: "inset(100% 0 0 0)", transform: "translateY(8px)" }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, clipPath: "inset(0% 0 0 0)", transform: "translateY(0px)" }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, clipPath: "inset(100% 0 0 0)", transform: "translateY(8px)" }}
            transition={{ duration: reduceMotion ? 0.08 : 0.18, ease: [0.32, 0.72, 0, 1] }}>
            <div className="assistant-mention-heading">{match?.query ? "Notes and folders" : "Recent"}</div>
            <div id="assistant-note-options" role="listbox" aria-label="Mention a note or folder" className="assistant-mention-list">
              {candidates.length ? candidates.map((target, index) => <button id={`assistant-note-${index}`} key={target.path} type="button" role="option" aria-selected={selectedMention === index} className="assistant-note-option" onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setSelectedMention(index)} onClick={() => attachMention(target)}>
                <KindIcon kind={target.isDir ? "folder" : isPdfPath(target.path) ? "pdf" : "note"} className="assistant-note-option-icon" />
                <span className="assistant-note-option-title">{target.isDir ? target.name : titleOf(target.path)}</span>
                {target.parent && <span className="assistant-note-option-path">{target.parent}</span>}
              </button>) : <p className="assistant-mention-empty">No matching notes or folders</p>}
            </div>
          </motion.div>}
        </AnimatePresence>
        <div className="assistant-composer">
        <div className="flex flex-wrap gap-1 empty:hidden px-3 pt-3">
          {current && includeNote && <span className="assistant-context-pill max-w-full"><KindIcon kind={current.pdf ? "pdf" : "note"} className="size-3 shrink-0" richClassName="size-3.5" /><span className="truncate">{current.title}</span><button type="button" aria-label={`Remove ${current.title} from context`} className="assistant-pill-x" onClick={() => setIncludeNote(false)}><X className="size-3" /></button></span>}
          {files.map((file, index) => <span key={`${index}:${file.name}`} className="assistant-context-pill"><Paperclip className="size-3 shrink-0" /><span>{file.name}</span><button type="button" aria-label={`Remove ${file.name}`} className="assistant-pill-x" onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><X className="size-3" /></button></span>)}
        </div>
          <EditorContent editor={composer} />
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5">
            <Tip label="Attach files"><button type="button" className="assistant-icon" aria-label="Attach files" onClick={() => void attachFiles()}><Paperclip className="size-4" /></button></Tip>
            {current && !includeNote && <Tip label={current.pdf ? "Add current PDF" : "Add current note"}><button type="button" className="assistant-icon" aria-label={current.pdf ? "Add current PDF" : "Add current note"} onClick={() => setIncludeNote(true)}>{current.pdf ? <FileType className="size-4" /> : <FileText className="size-4" />}</button></Tip>}
            {agent && agentModes && agentModes.available.length > 1 && (() => {
              const current = chosenMode ?? agentModes.current;
              const modes = agentModes.available.map((mode) => describeMode(agent, mode));
              const label = modes.find((m) => m.id === current)?.name ?? "Mode";
              return (
                <DropdownMenu onOpenChange={(open) => { if (open) loadModes(); }}>
                  <Tip label="What the agent may do without asking"><DropdownMenuTrigger asChild><button type="button" className="assistant-agent-button" aria-label={`Agent mode: ${label}`}>{label}<ChevronDown className="size-3.5 opacity-60" /></button></DropdownMenuTrigger></Tip>
                  <DropdownMenuContent side="top" align="end" collisionPadding={8} className="w-72 max-w-[calc(100vw-2rem)] p-1.5" data-assistant>
                    <DropdownMenuLabel className="text-xs">Mode</DropdownMenuLabel>
                    {modes.map((mode) => (
                      <DropdownMenuItem key={mode.id} className="items-start gap-2.5 px-2.5 py-2" onSelect={() => useAssistant.getState().setMode(agent, mode.id)}>
                        <span className="min-w-0 flex-1 whitespace-normal break-words"><span className="block">{mode.name}</span>{mode.description && <span className="block text-xs text-muted-foreground">{mode.description}</span>}</span>
                        <Check className={`mt-0.5 size-3.5 shrink-0 ${mode.id === current ? "" : "invisible"}`} />
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            })()}
            <span className="flex-1" />
            <div className="flex min-w-0 items-center rounded-md bg-foreground/[0.04]">
              <ModelPicker agents={readyAgents} agent={agent ?? undefined} options={shownOptions} disabled={settingOption} running={!!run} onEffort={(id, value) => void chooseOption(id, value)} onSelect={(picked, option) => {
                setNewChatAgent(picked);
                void setDefaultAgent(picked).catch(() => {});
                if (picked === agent && option && !unknownAgent) void chooseOption(option.id, option.value);
                else if (option) useAssistant.getState().setChatOptions(scope, picked, { [option.id]: option.value });
                else useAssistant.getState().setChatAgent(scope, picked);
              }} />
            </div>
            {run && <Button type="button" variant="secondary" className="assistant-send" size="icon-sm" aria-label="Stop response" onClick={() => void useAssistant.getState().stop(scope).catch((cause) => setError(String(cause)))}><Square className="size-3.5 fill-current" /></Button>}
            {(!run || prompt.trim()) && <Button type="submit" className="assistant-send" size="icon-sm" aria-label={run ? "Queue message" : "Send message"} disabled={!prompt.trim() || preparing || settingOption || !!restoreError || status?.available === false}><ArrowUp className="size-4" /></Button>}
          </div>
        </div>
        </div>
      </form>}
    </aside>
  );
}

function QueuedMessages({ scope, items, paused, running, canResume }: { scope: string; items: QueuedFollowup[]; paused: boolean; running: boolean; canResume: boolean }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  return (
    <div className="assistant-queue" aria-label="Queued messages">
      <div className="assistant-queue-heading">{paused ? "Queue paused" : "Queued"}<InlineSeparator />{items.length}</div>
      <p className="assistant-queue-hint">Attached context is captured when queued.</p>
      {items.map((item, index) => <div className="assistant-queue-item" key={item.id}>
        {editing === item.id ? <>
          <textarea aria-label={`Edit queued message ${index + 1}`} className="assistant-queue-edit" value={draft} maxLength={16000} onChange={(event) => setDraft(event.target.value)} />
          <div className="assistant-queue-actions">
            <button type="button" disabled={!draft.trim()} onClick={() => { useAssistant.getState().editQueued(scope, item.id, draft); setEditing(null); }}>Save</button>
            <button type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </> : <>
          <p>{item.text}</p>
          <div className="assistant-queue-actions">
            <button type="button" aria-label={`Edit queued message ${index + 1}`} onClick={() => { useAssistant.getState().pauseQueue(scope); setEditing(item.id); setDraft(item.text); }}>Edit</button>
            <button type="button" aria-label={`Remove queued message ${index + 1}`} onClick={() => useAssistant.getState().removeQueued(scope, item.id)}>Remove</button>
          </div>
        </>}
      </div>)}
      {paused && <button type="button" className="assistant-queue-resume" disabled={!!editing || !canResume} onClick={() => useAssistant.getState().resumeQueue(scope)}>{running ? "Resume queue" : "Send queued messages"}</button>}
    </div>
  );
}

/** Stays visible through text, tools and checkpoint finalization until the run actually ends. */
function RunStatus({ activity }: { activity: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="assistant-status" role="status">
      <span className="assistant-running-dot" aria-hidden />
      <span className="assistant-shimmer">{activity || "Working…"}</span>
      {elapsed >= 4 && <span className="assistant-status-time">{elapsed}s</span>}
    </p>
  );
}
