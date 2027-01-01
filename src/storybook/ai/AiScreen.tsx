import { emit } from "@tauri-apps/api/event";
import { AssistantSettings } from "@/components/assistant/AssistantSettings";
import { AGENT_NAMES, agentsFound, type AgentId, type AgentInfo, type AuthChoice, type InstallProgress } from "@/lib/assistantAgents";
import { giveDesktop } from "@/storybook/desktop";
import "@/storybook/screens.css";
import "./ai.css";

/** What a screen starts with, and what is pressed to get to it. */
export interface AiScreenProps {
  /** How agents differ from everything being connected. */
  agents?: Partial<Record<AgentId, keyof typeof STATES>>;
  /** Looking for agents never ends, or fails. */
  look?: "waits" | "fails";
  /** No agent was ever found before, so none shows meanwhile. */
  first?: boolean;
  /** Where an install stops, instead of going through. */
  install?: InstallProgress["stage"] | "fails";
  /** The ways to sign in an agent offers. */
  methods?: (keyof typeof METHODS)[];
  /** Signing in never ends, or fails, instead of going through. */
  signIn?: "waits" | "fails";
  /** With the saved chats. */
  whole?: boolean;
  /** The buttons pressed, by how their names start. */
  press?: string[];
}

const MB = 1024 * 1024;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const never = () => new Promise<never>(() => {});

const STATES = {
  signedOut: { auth: "login-required", account: null, email: null },
  /** Signed in, but it doesn't say as whom. */
  noEmail: { email: null },
  apiKey: { account: "API key", email: null },
  missing: { installed: false, version: null, auth: "unknown", account: null, email: null, runtime: null, installable: true, source: null },
  /** Its own app is there, but not what connects it to Glade. */
  noAdapter: { runtime: null, installable: true, source: null },
  noDownload: { runtime: null, installable: false, source: null },
  byGlade: { source: "glade" },
} satisfies Record<string, Partial<AgentInfo>>;

const METHODS = {
  browser: { id: "browser", name: "ChatGPT account", description: "Sign in with your browser", kind: "browser" },
  terminal: { id: "terminal", name: "Terminal", description: "Sign in with the agent's own command", kind: "terminal" },
  "api-key": { id: "api-key", name: "API key", description: "Use an OpenAI API key", kind: "api-key" },
} satisfies Record<string, AuthChoice>;

const agent = (id: AgentId, version: string, fields: Partial<AgentInfo>): AgentInfo =>
  ({ id, name: AGENT_NAMES[id], login: "", installed: true, version, auth: "signed-in", account: null, email: null, supported: true, runtime: `/usr/bin/${id}`, installable: false, source: "system", ...fields });
const CONNECTED: AgentInfo[] = [
  agent("codex", "0.169.0", { account: "ChatGPT", email: "me@example.com" }),
  agent("claude", "2.1.0", { email: "me@example.com" }),
  agent("opencode", "2.5.1", { auth: "unknown", source: "glade" }),
  agent("antigravity", "1.5.25", { auth: "unknown" }),
];

/** A made-up desktop side that changes as things are pressed. Returns what ends it. */
export function startScreen({ agents: differ = {}, look, first, install, methods = ["browser"], signIn }: AiScreenProps): () => void {
  let agents = CONNECTED.map((entry) => {
    const state = differ[entry.id];
    if (!state) return entry;
    const gone = entry.id === "antigravity" && state === "missing";
    return { ...entry, ...STATES[state], ...(gone && { installable: false }) } as AgentInfo;
  });
  const connect = (id: AgentId, fields: Partial<AgentInfo>) => {
    agents = agents.map((entry) => entry.id === id ? { ...entry, ...fields } : entry);
  };
  let ended = false;
  const tell = (id: AgentId, running: boolean, progress: InstallProgress | null, error: string | null = null) =>
    void emit("assistant-install", { agent: id, running, progress, error });
  const cancelled = new Set<AgentId>();

  const runInstall = async (id: AgentId) => {
    cancelled.delete(id);
    const total = 131 * MB;
    const steps: InstallProgress[] = [
      ...[0, 12, 34, 58, 79, 104, 131].map((received) => ({ stage: "downloading" as const, received: received * MB, total })),
      ...(["verifying", "unpacking", "installing"] as const).map((stage) => ({ stage, received: total, total })),
    ];
    for (const step of steps) {
      tell(id, true, step);
      await wait(250);
      if (install === "fails" && step.received === 58 * MB) return tell(id, false, null, "The download was interrupted. Check your connection and try again.");
      // A download stops where there is something to see.
      if (install === step.stage && (install !== "downloading" || step.received === 58 * MB)) await new Promise<void>((done) => {
        const timer = setInterval(() => { if (ended || cancelled.has(id)) { clearInterval(timer); done(); } }, 50);
      });
      if (ended) return;
      if (cancelled.has(id)) return tell(id, false, null, "Install cancelled");
    }
    // What it installs still has to be signed in to, where it can tell.
    connect(id, { installed: true, version: "1.0.0", runtime: `/glade/${id}`, source: "glade", ...(id === "opencode" ? {} : STATES.signedOut as Partial<AgentInfo>) });
    tell(id, false, null);
  };

  const invoke = async (command: string, args: any) => {
    switch (command) {
      case "assistant_agents":
        if (look === "waits") return never();
        await wait(150);
        if (look === "fails") throw "Could not look for installed agents";
        return structuredClone(agents);
      case "assistant_running_installs": return {};
      case "assistant_install_agent": await runInstall(args.agent); return null;
      case "assistant_cancel_install": cancelled.add(args.agent); return null;
      case "assistant_auth_methods": await wait(300); return methods.map((method) => METHODS[method]);
      case "assistant_sign_in": {
        const terminal = args.method === "terminal" || args.method === "glade-terminal-login";
        if (signIn === "fails") { await wait(300); throw "The agent did not accept the sign-in. Try again."; }
        // A terminal opens at once, and what happens there shows once the person is done.
        if (!terminal) await (signIn === "waits" ? never() : wait(1500));
        if (args.agent !== "antigravity" && signIn !== "waits") connect(args.agent, { auth: "signed-in", account: null, email: "me@example.com" });
        return null;
      }
    }
  };
  // What another story left behind is not to show first.
  agentsFound.set(first ? null : structuredClone(agents));
  const takeAway = giveDesktop({ invoke }, {});
  return () => {
    ended = true;
    agents.forEach((entry) => tell(entry.id, false, null, "Install cancelled"));
    takeAway();
  };
}

export function AiScreen({ whole }: AiScreenProps) {
  return (
    <div className="story-screen">
      <div data-story-box className={whole ? "whole" : undefined}>
        <AssistantSettings />
      </div>
    </div>
  );
}
