import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { AGENTS_CHANGED, getAgents, type AgentId, type InstallProgress } from "@/lib/assistantAgents";

/** One step of an install, sent to every window. `running` is false once it has ended. */
interface InstallEvent { agent: AgentId; running: boolean; progress: InstallProgress | null; error: string | null }

interface Installs {
  /** Agents being installed. Null until the first progress arrives. */
  running: Partial<Record<AgentId, InstallProgress | null>>;
  /** Why an agent's last install failed, until it is tried again. */
  errors: Partial<Record<AgentId, string>>;
}

// Kept outside React: the backend goes on installing after Settings closes.
let installs: Installs = { running: {}, errors: {} };
const listeners = new Set<() => void>();
let connected = false;

function without<T>(record: Partial<Record<AgentId, T>>, id: AgentId) {
  const next = { ...record };
  delete next[id];
  return next;
}

function update(next: Partial<Installs>) {
  installs = { ...installs, ...next };
  listeners.forEach((listener) => listener());
}

const setRunning = (id: AgentId, progress: InstallProgress | null) =>
  update({ running: { ...installs.running, [id]: progress }, errors: without(installs.errors, id) });

function fail(id: AgentId, error: string) {
  update({
    running: without(installs.running, id),
    errors: error === "Install cancelled" ? without(installs.errors, id) : { ...installs.errors, [id]: error },
  });
}

async function succeed(id: AgentId) {
  // Looked up before the row stops showing progress, so it never offers Install again in between.
  const found = getAgents(true);
  window.dispatchEvent(new Event(AGENTS_CHANGED));
  await found.catch(console.error);
  update({ running: without(installs.running, id) });
}

function connect() {
  if (connected) return;
  connected = true;
  // An event is newer than the list of running installs, which may arrive after it.
  const heard = new Set<AgentId>();
  void listen<InstallEvent>("assistant-install", ({ payload }) => {
    heard.add(payload.agent);
    if (payload.running) setRunning(payload.agent, payload.progress);
    else if (payload.error) fail(payload.agent, payload.error);
    else void succeed(payload.agent);
  })
    .then(() => invoke<Installs["running"] | null>("assistant_running_installs"))
    .then((running) => {
      for (const [id, progress] of Object.entries(running ?? {}) as [AgentId, InstallProgress | null][]) {
        if (!heard.has(id)) setRunning(id, progress);
      }
    })
    .catch(console.error);
}

function subscribe(listener: () => void): () => void {
  connect();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Installs running in any window, and the last failures. */
export function useAgentInstalls(): Installs {
  return useSyncExternalStore(subscribe, () => installs, () => installs);
}

/** Starts an install. Its progress and result arrive as events, whoever is still looking. */
export async function installAgent(id: AgentId): Promise<void> {
  setRunning(id, null);
  try { await invoke("assistant_install_agent", { agent: id }); }
  catch (cause) { fail(id, String(cause)); }
}

export function clearInstallError(id: AgentId) {
  if (installs.errors[id]) update({ errors: without(installs.errors, id) });
}
