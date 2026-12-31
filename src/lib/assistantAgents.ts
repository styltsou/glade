import { invoke } from "@tauri-apps/api/core";

export type AgentId = "codex" | "claude" | "opencode" | "antigravity";

export const AGENT_NAMES: Record<AgentId, string> = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  antigravity: "Antigravity CLI",
};

/** Plain labels for Codex's presets; wire ids and unfamiliar agents' modes stay as advertised. */
export function describeMode(agent: AgentId, mode: { id: string; name: string; description?: string | null }) {
  if (agent !== "codex") return mode;
  const descriptions: Record<string, { name: string; description: string }> = {
    "read-only": { name: "Ask first", description: "Read notes freely. Ask before making changes or using the internet." },
    "workspace-write": { name: "Edit notes", description: "Change notes in this folder, including moving and deleting them, without asking first." },
    "agent": { name: "Review for me", description: "Let Codex review actions automatically and ask when it needs your decision." },
    "agent-full-access": { name: "Full access", description: "Use the internet and change files anywhere on your computer without asking." },
  };
  return { ...mode, ...descriptions[mode.id] };
}

/** What the model field accepts for each agent. */
export const MODEL_HINTS: Record<AgentId, string> = {
  codex: "Leave empty for Codex's default.",
  claude: "An alias such as sonnet or opus, or a full model ID.",
  opencode: "provider/model, for example opencode/big-pickle.",
  antigravity: "Choose a model in the chat picker.",
};

export interface AgentInfo {
  id: AgentId;
  name: string;
  login: string;
  installed: boolean;
  version: string | null;
  auth: "signed-in" | "login-required" | "unknown";
  account: string | null;
  supported: boolean;
  runtime: string | null;
  installable: boolean;
  /** "system" when already on this machine, "glade" when Glade installed it. */
  source: "system" | "glade" | null;
  /** A newer registry version than Glade's install. */
  update: string | null;
}

/** What a row offers next. */
export type AgentAction = "install" | "sign-in" | null;

export interface AssistantConfig { agent: AgentId; executable: string; model: string }

export type Tone = "ready" | "attention" | "quiet";

/** The state in the pill beside the name, the line under the agent's name, and what it offers next. */
export function describeAgent(agent: AgentInfo, selected = false): { state: string; tone: Tone; detail: string; ready: boolean; action: AgentAction } {
  const own = agent.source === "glade";
  const facts = agent.account ? `Signed in with ${agent.account}${own ? ", installed by Glade" : ""}` : own ? "Installed by Glade" : "";
  if (!agent.runtime) {
    if (agent.id === "antigravity") return { state: "Not installed", tone: "quiet", detail: "Install the Antigravity CLI, then sign in with agy.", ready: false, action: null };
    if (agent.installable) return { state: "Not installed", tone: "quiet", detail: agent.installed ? "Glade can add what it needs to connect" : "Installs from the ACP Registry", ready: false, action: "install" };
    return agent.installed
      ? { state: "Not set up", tone: "attention", detail: "Choose its ACP runtime under Advanced", ready: false, action: null }
      : { state: "Not installed", tone: "quiet", detail: "", ready: false, action: null };
  }
  if (agent.auth === "login-required") return { state: "Sign in needed", tone: "attention", detail: facts, ready: false, action: "sign-in" };
  if (agent.id === "antigravity" && agent.auth === "unknown") return { state: selected ? "In use" : "Available", tone: selected ? "ready" : "quiet", detail: "Uses Antigravity's own sign-in, settings and plugins", ready: true, action: null };
  return { state: selected ? "In use" : "Ready", tone: selected ? "ready" : "quiet", detail: facts, ready: true, action: null };
}

export interface AuthChoice { id: string; name: string; description: string | null; kind: "browser" | "terminal" | "api-key" }

export interface InstallProgress { stage: "downloading" | "verifying" | "unpacking" | "installing"; received: number; total: number | null }

const MB = 1024 * 1024;

/** "Downloading 34 of 131 MB", "Checking the download"… */
export function describeProgress(progress: InstallProgress | null): string {
  if (!progress) return "Starting…";
  switch (progress.stage) {
    case "downloading": {
      const received = Math.round(progress.received / MB);
      return progress.total ? `Downloading ${received} of ${Math.round(progress.total / MB)} MB` : `Downloading ${received} MB`;
    }
    case "verifying": return "Checking the download";
    case "unpacking": return "Unpacking";
    case "installing": return "Installing";
  }
}

// Probing starts a few short processes per agent, so one result is shared until something changes.
let cached: Promise<AgentInfo[]> | null = null;

export function getAgents(refresh = false): Promise<AgentInfo[]> {
  if (refresh || !cached) {
    cached = invoke<AgentInfo[]>("assistant_agents");
    cached.catch(() => { cached = null; });
  }
  return cached;
}

export const AGENTS_CHANGED = "glade:assistant-config-changed";

/** Switches the assistant to another agent. Its model and runtime override start empty. */
export async function selectAgent(id: AgentId): Promise<void> {
  const config = await invoke<AssistantConfig>("assistant_get_config");
  if (config.agent === id) return;
  await invoke("assistant_save_config", { config: { agent: id, executable: "", model: "" } });
  window.dispatchEvent(new Event(AGENTS_CHANGED));
}
