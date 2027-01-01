// Development-only component preview. This is not part of the production build.
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { createRoot } from "react-dom/client";
import "./index.css";

mockWindows("main");
// Saved chats, in memory for the preview.
const now = Date.now();
const previewOptions = [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: "luna", options: [{ value: "luna", name: "Luna" }, { value: "small", name: "Small" }] },
  { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "medium", options: [{ value: "medium", name: "Medium" }, { value: "low", name: "Low" }] },
];
const savedChats = new Map<string, { id: string; scope: string; title: string; updated: number; messages: unknown[] }>([
  ["c1", { id: "c1", scope: "folder:/component-preview", title: "Summarize the polish ideas", updated: now - 3 * 60_000, messages: [{ id: "m1", role: "user", text: "Summarize the polish ideas" }, { id: "m2", role: "assistant", state: "complete", text: "Three themes stand out: spacing, motion and empty states." }] }],
  ["c2", { id: "c2", scope: "folder:/component-preview", title: "Delete the checked items in the grocery list", updated: now - 26 * 3600_000, messages: [{ id: "m3", role: "user", text: "Delete the checked items in the grocery list" }] }],
  ["c3", { id: "c3", scope: "folder:/component-preview", title: "Draft a release note for 0.4 with the new tabs, the assistant and everything else", updated: now - 9 * 86400_000, messages: [{ id: "m4", role: "user", text: "Draft a release note" }] }],
]);
// A pretend 12-second download, reported the way the backend does.
const installs = new Map<string, { stage: string; received: number; total: number }>();
const installed = new Set<string>();
const cancelled = new Set<string>();
async function previewInstall(agent: string) {
  if (installs.has(agent)) return;
  const total = 131 * 1024 * 1024;
  let error: string | null = null;
  for (let step = 0; step <= 60 && !error; step++) {
    const progress = { stage: "downloading", received: (total * step) / 60, total };
    installs.set(agent, progress);
    void emit("assistant-install", { agent, running: true, progress, error: null });
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (cancelled.delete(agent)) error = "Install cancelled";
  }
  installs.delete(agent);
  if (!error) installed.add(agent);
  void emit("assistant-install", { agent, running: false, progress: null, error });
  if (error) throw error;
}
const config = { agent: "codex", runtimes: {} as Record<string, string> };
// `?settings&agents=` shows other states: "signed-out", "missing" (Codex only), "none", "update" or "slow" (the first look ever, for 20 seconds).
const agentState = new URLSearchParams(location.search).get("agents");
if (agentState === "slow") localStorage.removeItem("glade-agents-v1");
const changedAgents = <T extends { id: string }>(agents: T[]) => agents.map((agent) => {
  const missing = { installed: false, version: null, runtime: null, installable: agent.id !== "antigravity", source: null };
  if (agentState === "none" || (agentState === "missing" && agent.id === "codex")) return installed.has(agent.id) ? agent : { ...agent, ...missing };
  if (agentState === "signed-out" && agent.id === "codex") return { ...agent, auth: "login-required", account: null };
  if (agentState === "update" && (agent.id === "codex" || agent.id === "opencode")) return { ...agent, source: "glade", update: "9.9.0" };
  return agent;
});
mockIPC((command, args) => {
  const a = args as Record<string, never>;
  if (command === "assistant_chats_list") return [...savedChats.values()].filter((c) => c.scope === a.scope).sort((x, y) => y.updated - x.updated).map(({ id, scope, title, updated }) => ({ id, scope, title, updated }));
  if (command === "assistant_chat_load") return savedChats.get(a.id);
  if (command === "assistant_chat_save") { const chat = a.chat as unknown as { id: string; scope: string; title: string; updated: number; messages: unknown[] }; savedChats.set(chat.id, chat); return null; }
  if (command === "assistant_chat_delete") { savedChats.delete(a.id); return null; }
  if (command === "assistant_chats_clear") { savedChats.clear(); return null; }
  if (command === "assistant_status") return { agent: a.agent, supported: true, available: true, executable: "/preview/codex-acp", reason: null };
  if (command === "assistant_agents" && agentState === "slow") return new Promise((resolve) => setTimeout(() => resolve([]), 20_000));
  if (command === "assistant_agents") return changedAgents([
    { id: "codex", name: "Codex", login: "codex login", installed: true, version: "0.169.0", auth: "signed-in", account: "ChatGPT", email: "me@example.com", supported: true, runtime: "/preview/codex-acp", installable: false, source: "system", update: null },
    { id: "claude", name: "Claude Code", login: "claude", installed: false, version: null, auth: "login-required", account: null, supported: true, runtime: installed.has("claude") ? "/preview/claude" : null, installable: true, source: null, update: null },
    { id: "opencode", name: "OpenCode", login: "opencode auth login", installed: true, version: "2.4.2", auth: "unknown", account: null, supported: true, runtime: "/preview/opencode", installable: false, source: "glade", update: null },
    { id: "antigravity", name: "Antigravity CLI", login: "agy acp --login", installed: true, version: "1.5.0", auth: "unknown", account: null, supported: true, runtime: "/preview/agy", installable: false, source: "system", update: null },
  ]);
  if (command === "assistant_auth_methods") return [
    { id: "oauth-personal", name: "Google account", description: "Sign in with Google in your browser", kind: "browser" },
    { id: "gemini-api-key", name: "API key", description: "Use a Gemini API key", kind: "api-key" },
  ];
  if (command === "assistant_sign_in" || command === "assistant_refresh_registry") return new Promise((resolve) => setTimeout(() => resolve(null), 1500));
  if (command === "assistant_warm") return true;
  if (command === "assistant_session_options" || command === "assistant_agent_options") return previewOptions;
  if (command === "assistant_set_session_option") { const option = previewOptions.find((option) => option.id === a.id); if (option) option.currentValue = a.value; return previewOptions; }
  // Codex's own modes, as its adapter offers them.
  if (command === "assistant_modes") return { current: "workspace-write", available: [
    { id: "read-only", name: "Read-only", description: "Requires approval to edit files and access the internet." },
    { id: "workspace-write", name: "Workspace access", description: "Edit workspace files; ask before writing outside the workspace or accessing the network." },
    { id: "agent", name: "Auto review", description: "Only ask for actions detected as potentially unsafe" },
    { id: "agent-full-access", name: "Full access", description: "Unrestricted access to the internet and any file on your computer" },
  ] };
  if (command === "assistant_forget") return null;
  if (command === "assistant_install_agent") return previewInstall(a.agent);
  if (command === "assistant_cancel_install") { cancelled.add(a.agent); return null; }
  if (command === "assistant_running_installs") return Object.fromEntries(installs);
  if (command === "assistant_get_config") return config;
  if (command === "assistant_set_default_agent") { config.agent = a.agent; return null; }
  if (command === "assistant_set_runtime") { config.runtimes[a.agent] = a.executable; return null; }
  // A runtime named "wrong" shows a failed check.
  if (command === "assistant_check") return new Promise((resolve, reject) => setTimeout(() => (config.runtimes[a.agent] === "wrong" ? reject("Could not start Codex. Check its installation.") : resolve(null)), 1200));
  if (command === "assistant_pick_files") return [{ name: "research.txt", content: "A development preview attachment." }];
  return null;
}, { shouldMockEvents: true });

const { AssistantDock } = await import("./components/assistant/AssistantDock");
const { SettingsDialog } = await import("./components/SettingsDialog");
const { TooltipProvider } = await import("./components/ui/tooltip");
const { useStore } = await import("./store");
const { useAssistant } = await import("./store/assistant");
const { KindIconPaints } = await import("./components/KindIcon");
const { ConfirmDialog } = await import("./components/ConfirmDialog");
const { SidebarToggleIcon } = await import("./components/SidebarToggleIcon");

const scope = "folder:/component-preview";
const note = { id: "preview", path: "bug-fixes-polish-ideas.md", title: "bug-fixes-polish-ideas", body: "# Product ideas\n\nA quiet place to shape the next version.", created: null, updated: null, preview: "", tags: [] };
useStore.setState({ target: { kind: "folder", path: "/component-preview" }, activeNote: note, noteCache: { [note.path]: note }, idToPath: { preview: note.path, research: "research.md", roadmap: "roadmap.md", notes: "meeting-notes.md" } });
useAssistant.setState({ open: true });
// `?seed` opens with a conversation, to look at message styling.
if (new URLSearchParams(location.search).has("seed")) useAssistant.setState({ chats: { [scope]: { id: "seed", messages: [
  { id: "u1", role: "user", text: "Summarize this note, then tell me which ideas are worth building first.", context: ["bug-fixes-polish-ideas", "research/"] },
  { id: "a1", role: "assistant", state: "complete", at: Date.now() - 12 * 60_000, text: "The note is a running list of polish ideas for the editor.\n\n- **Quick wins:** hover states and spacing\n- **Bigger:** a reworked table of contents\n\nStart with `tableOfContents`, since two other ideas depend on it." },
  { id: "u2", role: "user", text: "Delete the checked items in the grocery list", context: ["Groceries"] },
  { id: "a2", role: "assistant", state: "complete", at: Date.now() - 20_000, text: 'Removed the two checked items.\n\n<glade-edit note="Groceries">\n<<<<<<< SEARCH\n- [x] Milk\n=======\n>>>>>>> REPLACE\n</glade-edit>', edits: [{ path: "groceries.md", title: "Groceries", changes: 2, status: "applied", before: "a", after: "b" }] },
  { id: "u3", role: "user", text: "And tidy the meeting notes" },
  { id: "a3", role: "assistant", state: "complete", text: 'I tightened the summary.\n\n<glade-edit note="Meeting notes">\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n</glade-edit>', edits: [{ path: "meeting-notes.md", title: "Meeting notes", changes: 1, status: "failed", error: "the text to change was not found in the note" }] },
] } } });
// `?running` (or `?running=text`) shows a turn in progress: before its text, or while it streams.
const running = new URLSearchParams(location.search).get("running");
const streamingText = "I read the roadmap and checked [the source](https://example.com/guide).\n\nI'm creating a launch note with the next steps.";
if (running !== null) useAssistant.setState({
  chats: { [scope]: { id: "running", messages: [
    { id: "ru", role: "user", text: "Summarize this note in three bullets" },
    { id: "ra", role: "assistant", state: "incomplete", text: running === "text" ? streamingText : "", ...(running === "text" ? { tools: [
      { id: "read", kind: "execute", status: "completed", command: "cat roadmap.md", cwd: "/component-preview", at: streamingText.indexOf("\n\n") },
      { id: "create", kind: "edit", status: "in_progress", diffs: [{ path: "/component-preview/launch.md", old: "", new: "# Launch ideas", created: true }], at: streamingText.length },
    ] } : {}) },
  ] } },
  runs: { [scope]: { id: "ra", conversation: "running", activity: running === "text" ? "Creating launch…" : "Starting Codex…" } },
});
// `?approval` shows an answer waiting for approval, and one already answered.
if (new URLSearchParams(location.search).has("approval")) useAssistant.setState({
  chats: { [scope]: { id: "approval", messages: [
    { id: "pu", role: "user", text: "File the grocery list under lists and remove the old drafts folder" },
    { id: "pa", role: "assistant", state: "complete", text: "I'll move the grocery list into lists and delete old drafts.", approval: { requests: [
      { kind: "move", target: "file", label: "Move note “groceries.md” to “lists”" },
      { kind: "delete", target: "folder", label: "Delete folder “old drafts” (to the system trash)" },
    ] } },
  ] } },
});
// `?tools` shows an agent using its own tools; `?tools=done` shows the finished turn with its checkpoint: calls placed in the text, a diff, and a permission card waiting.
const done = new URLSearchParams(location.search).get("tools") === "done";
const toolText = "I'll look at the roadmap first. Two items are done, so I ticked them. Now the drafts folder.";
const after = (sentence: string) => toolText.indexOf(sentence) + sentence.length;
if (new URLSearchParams(location.search).has("tools")) useAssistant.setState({
  chats: { [scope]: { id: "tools", messages: [
    { id: "tu", role: "user", text: "Tick off the done items in the roadmap and remove the old drafts folder" },
    { id: "ta", role: "assistant", state: done ? "complete" : "incomplete", ...(done ? { checkpoint: { id: "cp", state: "applied" as const, summary: { changed: ["roadmap.md"], created: ["ideas/launch.md"], deleted: ["old-drafts/first.md"], moved: [["inbox.md", "archive/inbox.md"]] as [string, string][], yours: ["meeting-notes.md"], relinked: ["index.md"] } } } : {}), text: toolText, tools: [
      { id: "t1", title: "Read roadmap.md", kind: "read", status: "completed", locations: ["/component-preview/roadmap.md"], at: after("first.") },
      { id: "t2", title: "Edit roadmap.md", kind: "edit", status: "completed", at: after("ticked them."), diffs: [{ path: "/component-preview/roadmap.md", old: "# Roadmap\n\n- [ ] Graph view\n- [ ] Releases\n- [ ] Templates\n", new: "# Roadmap\n\n- [x] Graph view\n- [x] Releases\n- [ ] Templates\n" }] },
      { id: "t3", title: "Run git status", kind: "execute", status: "failed", output: "fatal: not a git repository", at: after("ticked them.") },
      { id: "t4", title: "Run rm -r old-drafts", kind: "execute", status: "pending", at: after("folder.") },
    ], permissions: [
      { id: "p1", title: "Run rm -r old-drafts", kind: "execute", detail: "rm -r old-drafts", locations: [], options: [
        { id: "allow", name: "Allow", kind: "allow_once" }, { id: "always", name: "Always Allow", kind: "allow_always" }, { id: "reject", name: "Reject", kind: "reject_once" },
      ] },
    ] },
  ] } },
  ...(done ? {} : { runs: { [scope]: { id: "ta", conversation: "tools", activity: "Waiting for your approval…" } } }),
});
const { applyToDOM } = await import("./store/slices/themeSlice");
applyToDOM("claude", "dark");

function Preview() {
  const open = useAssistant((s) => s.open);
  return <TooltipProvider><div className="app-frame flex h-screen flex-col bg-sidebar text-foreground">
    <header className="flex h-10 shrink-0 items-center justify-between px-3 text-xs text-muted-foreground"><span>Glade component preview</span><button aria-label="Toggle assistant" className="assistant-icon" onClick={() => useAssistant.getState().toggle()}><span className="inline-flex -scale-x-100"><SidebarToggleIcon expanded={open} /></span></button></header>
    <div className="relative flex min-h-0 flex-1"><div className="document-area sidebar-motion mx-1.5 mb-1.5 flex min-w-0 flex-1" style={{ marginRight: open ? 0 : 6 }}><div className="pane-area flex min-w-0 flex-1"><div className="relative flex min-w-0 flex-1"><main className="surface-page flex-1 p-10"><h1 className="text-2xl font-medium">Product ideas</h1><p className="mt-4 text-sm text-muted-foreground">A quiet place to shape the next version.</p></main></div></div></div><AssistantDock scope={scope} /></div>
  </div><SettingsDialog /></TooltipProvider>;
}
const { Onboarding } = await import("./components/Onboarding");
// `?onboarding` shows the first-run screen instead.
const onboarding = new URLSearchParams(location.search).has("onboarding");
// `?settings` shows only the Settings window, for installing agents.
if (new URLSearchParams(location.search).has("settings")) {
  // Settings → Sync as well, to see the two beside each other.
  const service = { configured: true, connecting: false, own_key: null, account: null };
  useStore.setState({ settingsOpen: true, sync: { folder: null, providers: [
    { ...service, id: "google_drive", name: "Google Drive" },
    { ...service, id: "dropbox", name: "Dropbox", account: { id: "1", name: "Ada", email: "ada@example.com" } },
  ] } });
  createRoot(document.getElementById("root")!).render(<TooltipProvider><KindIconPaints /><ConfirmDialog /><button type="button" className="m-4 text-sm" onClick={() => useStore.getState().setSettingsOpen(true)}>Open settings</button><SettingsDialog /></TooltipProvider>);
} else createRoot(document.getElementById("root")!).render(onboarding ? <TooltipProvider><div className="flex h-screen flex-col bg-background text-foreground"><Onboarding /></div></TooltipProvider> : <Preview />);
