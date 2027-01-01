import { describe, expect, it } from "vitest";
import { describeAgent, describeMode, type AgentInfo } from "./assistantAgents";

const agent = (overrides: Partial<AgentInfo>): AgentInfo => ({
  id: "codex", name: "Codex", login: "codex login", installed: true, version: "0.169.0", auth: "signed-in",
  account: "ChatGPT", supported: true, runtime: "/bin/codex-acp", installable: false, source: "system", update: null, ...overrides,
});

describe("describeAgent", () => {
  it("marks a signed-in agent with a runtime as ready, and in use when selected", () => {
    expect(describeAgent(agent({}))).toMatchObject({ state: "Ready", ready: true, detail: "Signed in with ChatGPT" });
    expect(describeAgent(agent({}), true).state).toBe("In use");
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
    expect(describeAgent(agent({ installed: true, runtime: null, installable: false }))).toMatchObject({ state: "Not set up", action: null });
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
