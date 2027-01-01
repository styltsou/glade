import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAgents, type AssistantConfig } from "@/lib/assistantAgents";
import { AssistantSettings } from "./AssistantSettings";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
const state = vi.hoisted(() => ({ alwaysAllowed: [] as string[] }));
vi.mock("@/store/assistant", () => ({ useAssistant: (select: (value: typeof state) => unknown) => select(state) }));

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
const inUse = () => [...host.querySelectorAll(".assistant-agent-row")].filter((row) => row.querySelector('[role="status"]:not([inert] *)')?.textContent === "In use").map((row) => row.querySelector(".truncate")!.textContent);
const saves = () => vi.mocked(invoke).mock.calls.filter(([command]) => command === "assistant_save_config").map(([, args]) => (args as { config: AssistantConfig }).config);

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  config = { agent: "codex", executable: "" };
  refusal = null;
  state.alwaysAllowed = [];
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args) => {
    if (command === "assistant_get_config") return config;
    if (command === "assistant_save_config") { config = (args as { config: AssistantConfig }).config; return null; }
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

it("explains agent-controlled permissions, and lists what older chats were allowed", async () => {
  await show();
  expect(host.textContent).toContain("Some modes allow commands, moves and deletions inside your notes folder without asking.");
  expect(button("Ask again before deleting files and folders")).toBeUndefined();
  await act(async () => root.unmount());
  state.alwaysAllowed = ["delete"];
  await show();
  expect(button("Ask again before deleting files and folders")).toBeDefined();
});

it("switches to another agent, without the last one's runtime", async () => {
  config = { agent: "codex", executable: "/mine/codex" };
  await show();
  expect(inUse()).toEqual(["Codex"]);
  expect(button("Use Codex")).toBeUndefined();
  expect(button("Use OpenCode")).toBeUndefined();
  await click("Use Claude Code");
  expect(saves()).toEqual([{ agent: "claude", executable: "" }]);
  expect(inUse()).toEqual(["Claude Code"]);
  expect(button("Options for Codex")).toBeUndefined();
  expect(button("Options for Claude Code")).toBeDefined();
});

it("says beside the agent why switching failed", async () => {
  await show();
  const answer = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => { if (command === "assistant_save_config") throw "Could not save AI settings"; return answer(command, args); });
  await click("Use Claude Code");
  expect(host.querySelector('.assistant-agent-item:nth-child(2) [role="alert"]')!.textContent).toBe("Could not save AI settings");
  expect(inUse()).toEqual(["Codex"]);
});

it("saves an agent's options and checks that it answers with them", async () => {
  await show();
  await click("Options for Codex");
  expect(field("ACP runtime").placeholder).toBe("/bin/codex");
  expect(button("Save and check")!.disabled).toBe(true);

  refusal = "The agent did not start";
  await type("ACP runtime", " /mine/codex ");
  await click("Save and check");
  expect(saves()).toEqual([{ agent: "codex", executable: "/mine/codex" }]);
  expect(host.querySelector('form [role="alert"]')!.textContent).toBe("The agent did not start");

  refusal = null;
  await click("Save and check");
  expect(saves()).toHaveLength(1);
  expect(host.textContent).toContain("Codex answered.");
  expect(button("Save and check")!.disabled).toBe(true);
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
