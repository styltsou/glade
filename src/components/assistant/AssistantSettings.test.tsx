import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAgents, type AgentId, type AssistantConfig } from "@/lib/assistantAgents";
import { AssistantSettings } from "./AssistantSettings";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@/store/assistant", () => ({ useAssistant: {} }));

let config: AssistantConfig;
let refusal: string | null;
let host: HTMLElement;
let root: Root;

const agent = (id: string, name: string, fields: object = {}) => ({ id, name, login: "", installed: true, version: "1.0.0", auth: "signed-in", account: null, supported: true, runtime: `/bin/${id}`, installable: false, source: "system", update: null, ...fields });
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name && !b.closest("[inert]"));
const click = (name: string) => act(async () => button(name)!.click());
const field = (label: string) => [...host.querySelectorAll("label")].find((l) => l.textContent === label)!.control as HTMLInputElement;
const type = (label: string, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(label), text);
  field(label).dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => host.querySelector("form")!.requestSubmit());
const connected = () => [...host.querySelectorAll(".assistant-agent-row")].filter((row) => row.querySelector('[role="status"]:not([inert] *)')?.textContent === "Connected").map((row) => row.querySelector(".truncate")!.textContent);
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "assistant_set_runtime").map(([, args]) => args);

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  config = { agent: "codex", runtimes: {} };
  refusal = null;
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args) => {
    if (command === "assistant_get_config") return config;
    if (command === "assistant_set_runtime") { const { agent, executable } = args as { agent: AgentId; executable: string }; config = { ...config, runtimes: { ...config.runtimes, [agent]: executable } }; return null; }
    if (command === "assistant_agents") return [agent("codex", "Codex"), agent("claude", "Claude Code"), agent("opencode", "OpenCode", { runtime: null })];
    if (command === "assistant_check" && refusal) throw refusal;
    return null;
  });
  host = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function show() {
  // Not the agents the last test found.
  await getAgents(true);
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><AssistantSettings /></TooltipProvider>));
  await act(async () => { await vi.waitFor(() => expect(host.querySelector('[aria-busy="true"]')).toBeNull()); });
}

it("lists connected agents side by side, with none to choose", async () => {
  await show();
  expect(connected()).toEqual(["Codex", "Claude Code"]);
  expect(button("Options for Codex")).toBeDefined();
  expect(button("Options for Claude Code")).toBeDefined();
  expect(host.textContent).not.toMatch(/\bUse\b|In use/);
});

it("keeps a runtime for each agent", async () => {
  config = { agent: "codex", runtimes: { codex: "/mine/codex", claude: "/mine/claude" } };
  await show();
  await click("Options for Claude Code");
  expect(field("ACP runtime").value).toBe("/mine/claude");
  await type("ACP runtime", "/other/claude");
  await click("Save");
  expect(saves()).toEqual([{ agent: "claude", executable: "/other/claude" }]);
  expect(invoke).toHaveBeenCalledWith("assistant_check", { agent: "claude" });
  expect(config.runtimes.codex).toBe("/mine/codex");
});

it("says in the panel why a runtime could not be saved", async () => {
  await show();
  const answer = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => { if (command === "assistant_set_runtime") throw "Could not save AI settings"; return answer(command, args); });
  await click("Options for Codex");
  await type("ACP runtime", "/mine/codex");
  await click("Save");
  expect(host.querySelector('form [role="alert"]')!.textContent).toBe("Could not save AI settings");
});

it("saves an agent's options and checks that it answers with them", async () => {
  await show();
  await click("Options for Codex");
  expect(field("ACP runtime").placeholder).toBe("/bin/codex");
  expect(button("Save")!.disabled).toBe(true);

  refusal = "The agent did not start";
  await type("ACP runtime", " /mine/codex ");
  await click("Save");
  expect(saves()).toEqual([{ agent: "codex", executable: "/mine/codex" }]);
  expect(host.querySelector('form [role="alert"]')!.textContent).toBe("The agent did not start");

  refusal = null;
  await click("Save");
  expect(saves()).toHaveLength(1);
  expect(host.textContent).toContain("Codex answered.");
  expect(button("Save")!.disabled).toBe(true);
  expect(host.querySelector('form [role="alert"]')).toBeNull();
  await click("Close");
  expect(host.querySelector("form:not([inert] *)")).toBeNull();
});

it("lets an installed agent without a runtime be given one", async () => {
  await show();
  await click("Options for OpenCode");
  await type("ACP runtime", "/mine/opencode");
  await submit();
  expect(saves()).toEqual([{ agent: "opencode", executable: "/mine/opencode" }]);
});
