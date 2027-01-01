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

export interface AgentInfo {
  id: AgentId;
  name: string;
  login: string;
  installed: boolean;
  version: string | null;
  auth: "signed-in" | "login-required" | "unknown";
  account: string | null;
  /** Its address, for the agents that say. */
  email?: string | null;
  supported: boolean;
  runtime: string | null;
  installable: boolean;
  /** "system" when already on this machine, "glade" when Glade installed it. */
  source: "system" | "glade" | null;
}

/** What a row offers next. */
export type AgentAction = "install" | "sign-in" | null;

/** `agent` is the one last picked in a chat, for the next new one. */
export interface AssistantConfig { agent: AgentId }

export type Tone = "ready" | "attention" | "quiet";

/** The state in the pill beside the name, the line under the agent's name, and what it offers next. */
export function describeAgent(agent: AgentInfo): { state: string; tone: Tone; detail: string; ready: boolean; action: AgentAction } {
  const own = agent.source === "glade";
  const who = agent.email ? `Signed in as ${agent.email}` : agent.account ? `Signed in with ${agent.account === "API key" ? "an API key" : agent.account}` : "";
  const facts = who ? `${who}${own ? ", installed by Glade" : ""}` : own ? "Installed by Glade" : "Found on this computer";
  if (!agent.runtime) {
    if (agent.id === "antigravity") return { state: "Not installed", tone: "quiet", detail: "Install the Antigravity CLI, then sign in with agy.", ready: false, action: null };
    if (agent.installable) return { state: "Not installed", tone: "quiet", detail: agent.installed ? "Glade can add what it needs to connect" : "Installs from the ACP Registry", ready: false, action: "install" };
    const none = "The ACP Registry has no download for this computer";
    return agent.installed
      ? { state: "Not set up", tone: "attention", detail: none, ready: false, action: null }
      : { state: "Not installed", tone: "quiet", detail: none, ready: false, action: null };
  }
  if (agent.auth === "login-required") return { state: "Sign in needed", tone: "attention", detail: "Not signed in", ready: false, action: "sign-in" };
  // It can't tell whether it is signed in, so this doesn't either.
  if (agent.id === "antigravity" && agent.auth === "unknown") return { state: "Available", tone: "quiet", detail: "Uses Antigravity's own sign-in, settings and plugins", ready: true, action: null };
  return { state: "Connected", tone: "ready", detail: facts, ready: true, action: null };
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

// What was found last, also before a restart, to show at once while it is looked up afresh.
export function remembered<T>(key: string, valid: (value: T) => boolean) {
  let value: T | null = null;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
    if (saved && valid(saved)) value = saved;
  } catch { /* nothing usable was saved */ }
  return {
    get: () => value,
    set(next: T | null) {
      value = next;
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* it is looked up again next time */ }
    },
  };
}
const known = (id: string) => id in AGENT_NAMES;
/** The agents as they were last found, or none before the first time. They may have changed since: `getAgents` tells. */
export const agentsFound = remembered<AgentInfo[]>("glade-agents-v1", (agents) => Array.isArray(agents) && agents.length > 0 && agents.every((agent) => known(agent?.id)));
const configRead = remembered<AssistantConfig>("glade-agent-config-v1", (config) => known(config.agent));

export const lastAgents = agentsFound.get;
/** The configuration as it was last read. */
export const lastConfig = configRead.get;

export async function getConfig(): Promise<AssistantConfig> {
  const config = await invoke<AssistantConfig>("assistant_get_config");
  configRead.set(config);
  return config;
}

/** New chats start with this agent. */
export async function setDefaultAgent(agent: AgentId): Promise<void> {
  await invoke("assistant_set_default_agent", { agent });
  await getConfig();
}

// Probing starts a few short processes per agent, so one result is shared until something changes.
let cached: Promise<AgentInfo[]> | null = null;

export function getAgents(refresh = false): Promise<AgentInfo[]> {
  if (refresh || !cached) {
    const found = invoke<AgentInfo[]>("assistant_agents");
    cached = found;
    // An earlier look that ends later is out of date.
    found.then((agents) => { if (cached === found) agentsFound.set(agents); }, () => { if (cached === found) cached = null; });
  }
  return cached;
}

export const AGENTS_CHANGED = "glade:assistant-config-changed";

/** Looks at every agent afresh and has whoever shows them read the result. */
export async function rescanAgents(): Promise<void> {
  const found = getAgents(true);
  window.dispatchEvent(new Event(AGENTS_CHANGED));
  await found;
}

let registry: Promise<void> | null = null;

/**
 * Fetches the list of agents that can be installed, once per window. The backend then brings the
 * ones Glade installed up to date, and sends `assistant-install` for each. Offline, it is tried again next time.
 */
export function refreshRegistry(): Promise<void> {
  registry ??= invoke<void>("assistant_refresh_registry").catch((cause) => { registry = null; throw cause; });
  return registry;
}

/** The one last picked, or any other that is ready when that one isn't. */
function choose(agents: AgentInfo[], last: AgentId): AgentId {
  const ready = agents.filter((agent) => describeAgent(agent).ready).map((agent) => agent.id);
  return ready.includes(last) ? last : ready[0] ?? last;
}

/** The agent a new chat starts with. */
export async function defaultAgent(): Promise<AgentId> {
  const [agents, config] = await Promise.all([getAgents().catch(() => []), getConfig().catch(() => null)]);
  return choose(agents, config?.agent ?? "codex");
}

/** The same from what was known last, or null before the first time. */
export function lastDefaultAgent(): AgentId | null {
  const agents = lastAgents();
  const config = lastConfig();
  return agents && config && choose(agents, config.agent);
}
