import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { getAgents } from "@/lib/assistantAgents";
import { AgentList } from "./AgentList";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));

it("offers Antigravity terminal sign-in when keyring status is unknown", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "assistant_agents") return [{ id: "antigravity", name: "Antigravity CLI", login: "agy acp --login", installed: true, auth: "unknown", runtime: "/bin/agy", supported: true, installable: false }];
    return null;
  });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><AgentList /></TooltipProvider>));
    expect(host.textContent).toContain("own sign-in");
    const signIn = [...host.querySelectorAll("button")].find((button) => button.textContent === "Sign in");
    expect(signIn).toBeDefined();
    await act(async () => signIn!.click());
    expect(invoke).toHaveBeenCalledWith("assistant_sign_in", { agent: "antigravity", method: "glade-terminal-login" });
    expect(host.textContent).toContain("Finish signing in in the terminal");
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});


const agent = (id: string, fields: object = {}) => ({ id, name: id, login: "", installed: true, version: "1.0.0", auth: "signed-in", account: null, runtime: `/bin/${id}`, supported: true, installable: false, source: "system", update: null, ...fields });
const missing = { installed: false, runtime: null, installable: true };
const signedOut = { auth: "login-required" };
const byHand = { auth: "unknown" };

it.each([
  ["connected agents, side by side", [agent("codex"), agent("claude")], { codex: [], claude: [] }],
  ["a missing install or sign-in", [agent("codex", missing), agent("claude", signedOut)], { codex: ["Install secondary"], claude: ["Sign in secondary"] }],
  ["an update", [agent("codex", { update: "2.0.0" })], { codex: ["Update secondary"] }],
  ["an agent Glade can't set up", [agent("claude", { runtime: null })], { claude: [] }],
  ["an agent that can't tell whether it is signed in", [agent("antigravity", byHand)], { antigravity: ["Sign in outline"] }],
  ["an agent to install by hand", [agent("antigravity", { ...missing, installable: false })], { antigravity: ["Install instructions link"] }],
] as const)("gives each row only the button it needs: %s", async (_, agents, expected) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockImplementation(async (command) => (command === "assistant_agents" ? agents : null));
  await getAgents(true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><AgentList /></TooltipProvider>));
    const rows = [...host.querySelectorAll(".assistant-agent-row")].map((row) => [
      row.querySelector(".truncate")!.textContent,
      [...row.querySelectorAll("button")].map((button) => `${button.textContent} ${button.dataset.variant}`),
    ]);
    expect(Object.fromEntries(rows)).toEqual(expected);
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it("shows the last known agents while it looks again, and a skeleton when there are none", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.resetModules();
  const { AgentList: Fresh } = await import("./AgentList");
  const { TooltipProvider: Tips } = await import("@/components/ui/tooltip");
  const { getAgents: look } = await import("@/lib/assistantAgents");
  let found = (_: unknown) => {};
  vi.mocked(invoke).mockImplementation((command) => command === "assistant_agents" ? new Promise((resolve) => { found = resolve; }) : Promise.resolve(null) as never);
  const host = document.body.appendChild(document.createElement("div"));
  const show = async () => { const root = createRoot(host); await act(async () => root.render(<Tips><Fresh /></Tips>)); return root; };
  let root = await show();
  try {
    expect(host.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(host.querySelectorAll(".assistant-agent-row")).toHaveLength(4);
    expect(host.querySelector("button")).toBeNull();
    await act(async () => found([agent("codex", missing)]));
    expect(host.querySelector("[aria-busy=true]")).toBeNull();
    await act(async () => root.unmount());

    void look(true);
    root = await show();
    expect(host.querySelector("[aria-busy=true]")).toBeNull();
    expect(host.querySelector("button")!.textContent).toBe("Install");
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});

it("looks again when it opens and when the window gets the focus back, for an account switched elsewhere", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let email = "one@example.com";
  vi.mocked(invoke).mockImplementation(async (command) => (command === "assistant_agents" ? [agent("codex", { email })] : null));
  await getAgents(true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const line = () => host.querySelector(".assistant-agent-row")!.textContent;
  try {
    email = "two@example.com";
    await act(async () => root.render(<TooltipProvider><AgentList /></TooltipProvider>));
    expect(line()).toContain("Signed in as two@example.com");
    email = "three@example.com";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(line()).toContain("Signed in as three@example.com");
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});
