import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { describeAgent, describeMode, type AgentInfo } from "./assistantAgents";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));

const agent = (overrides: Partial<AgentInfo>): AgentInfo => ({
  id: "codex", name: "Codex", login: "codex login", installed: true, version: "0.169.0", auth: "signed-in",
  account: "ChatGPT", supported: true, runtime: "/bin/codex-acp", installable: false, source: "system", ...overrides,
});

describe("describeAgent", () => {
  it("marks a signed-in agent with a runtime as connected", () => {
    expect(describeAgent(agent({}))).toMatchObject({ state: "Connected", ready: true, detail: "Signed in with ChatGPT" });
    expect(describeAgent(agent({ account: "API key" })).detail).toBe("Signed in with an API key");
    expect(describeAgent(agent({ email: "me@example.com" })).detail).toBe("Signed in as me@example.com");
    expect(describeAgent(agent({ email: "me@example.com", source: "glade" })).detail).toBe("Signed in as me@example.com, installed by Glade");
  });

  it("treats unknown sign-in as ready, since some CLIs cannot report it", () => {
    expect(describeAgent(agent({ auth: "unknown", account: null })).ready).toBe(true);
  });

  it("explains Antigravity's keyring uncertainty and user profile", () => {
    expect(describeAgent(agent({ id: "antigravity", auth: "unknown", account: null }))).toMatchObject({
      state: "Available", ready: true, detail: expect.stringContaining("settings and plugins"),
    });
    expect(describeAgent(agent({ id: "antigravity", runtime: null, installed: false }))).toMatchObject({
      state: "Not installed", ready: false, detail: expect.stringContaining("Antigravity CLI"),
    });
  });

  it("asks for sign-in once the agent can run", () => {
    expect(describeAgent(agent({ auth: "login-required" }))).toMatchObject({ state: "Sign in needed", action: "sign-in", ready: false, detail: "Not signed in" });
  });

  it("offers an install from the registry when nothing can run yet", () => {
    expect(describeAgent(agent({ installed: false, runtime: null, installable: true }))).toMatchObject({ state: "Not installed", action: "install", detail: "Installs from the ACP Registry" });
    expect(describeAgent(agent({ installed: true, runtime: null, installable: true })).detail).toBe("Glade can add what it needs to connect");
    expect(describeAgent(agent({ installed: true, runtime: null, installable: false }))).toMatchObject({ state: "Not set up", action: null, detail: "The ACP Registry has no download for this computer" });
  });

  it("says when Glade installed the agent", () => {
    expect(describeAgent(agent({ source: "glade", account: null })).detail).toBe("Installed by Glade");
    expect(describeAgent(agent({ account: null })).detail).toBe("Found on this computer");
    expect(describeAgent(agent({ source: "glade" })).detail).toBe("Signed in with ChatGPT, installed by Glade");
  });

  it("leaves uninstalled agents quiet", () => {
    expect(describeAgent(agent({ installed: false, runtime: null }))).toMatchObject({ state: "Not installed", tone: "quiet", ready: false, action: null });
  });
});

it("uses plain Codex mode names while preserving permission ids and unfamiliar modes", () => {
  expect(describeMode("codex", { id: "workspace-write", name: "Workspace access" })).toMatchObject({
    id: "workspace-write", name: "Edit notes", description: expect.stringContaining("moving and deleting"),
  });
  expect(describeMode("codex", { id: "read-only", name: "Read-only" })).toMatchObject({ id: "read-only", name: "Ask first" });
  const other = { id: "write", name: "Custom write mode", description: "Agent's own policy" };
  expect(describeMode("opencode", other)).toEqual(other);
  expect(describeMode("codex", other)).toEqual(other);
});

describe("the agents found last", () => {
  // Each import is a new start of the app; the window's storage stays.
  const start = async () => { vi.resetModules(); return import("./assistantAgents"); };
  beforeEach(() => localStorage.clear());

  it("are there at once after a restart, until a look finds something else", async () => {
    const first = await start();
    expect(first.lastAgents()).toBeNull();
    vi.mocked(invoke).mockResolvedValue([agent({})]);
    await first.getAgents();

    const second = await start();
    expect(second.lastAgents()).toEqual([agent({})]);
    vi.mocked(invoke).mockResolvedValue([agent({ version: "2.0.0" })]);
    await second.getAgents();
    expect(second.lastAgents()![0].version).toBe("2.0.0");
  });

  it("are not replaced by an earlier look that ends later", async () => {
    const agents = await start();
    let endFirst = (_: AgentInfo[]) => {};
    vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => { endFirst = resolve; })).mockResolvedValueOnce([agent({ version: "2.0.0" })]);
    const early = agents.getAgents();
    await agents.getAgents(true);
    endFirst([agent({ version: "1.0.0" })]);
    await early;
    expect(agents.lastAgents()![0].version).toBe("2.0.0");
  });

  it("are ignored when what was saved is not usable", async () => {
    for (const saved of ["{", "{}", "[]", '[{"id":"gone"}]', "[null]"]) {
      localStorage.setItem("glade-agents-v1", saved);
      expect((await start()).lastAgents()).toBeNull();
    }
  });
});

describe("the agent a new chat starts with", () => {
  const start = async (agents: AgentInfo[], last: string) => {
    vi.resetModules();
    localStorage.clear();
    vi.mocked(invoke).mockImplementation(async (command) => command === "assistant_agents" ? agents : command === "assistant_get_config" ? { agent: last } : null);
    return import("./assistantAgents");
  };
  const claude = agent({ id: "claude" });

  it("is the one last picked, or one that is connected when that one isn't", async () => {
    expect(await (await start([agent({}), claude], "claude")).defaultAgent()).toBe("claude");
    expect(await (await start([agent({ auth: "login-required" }), claude], "codex")).defaultAgent()).toBe("claude");
    expect(await (await start([agent({ runtime: null })], "codex")).defaultAgent()).toBe("codex");
  });

  it("is known at once after the first time", async () => {
    const agents = await start([agent({ runtime: null }), claude], "codex");
    expect(agents.lastDefaultAgent()).toBeNull();
    await agents.defaultAgent();
    expect(agents.lastDefaultAgent()).toBe("claude");
  });
});
