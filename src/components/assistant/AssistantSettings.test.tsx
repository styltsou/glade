import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAgents } from "@/lib/assistantAgents";
import { AssistantSettings } from "./AssistantSettings";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@/store/assistant", () => ({ useAssistant: {} }));

let host: HTMLElement;
let root: Root;

const agent = (id: string, name: string, fields: object = {}) => ({ id, name, login: "", installed: true, version: "1.0.0", auth: "signed-in", account: null, supported: true, runtime: `/bin/${id}`, installable: false, source: "system", update: null, ...fields });
const connected = () => [...host.querySelectorAll(".assistant-agent-row")].filter((row) => row.querySelector('[role="status"]:not([inert] *)')?.textContent === "Connected").map((row) => row.querySelector(".truncate")!.textContent);
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockReset().mockImplementation(async (command) => {
    if (command === "assistant_agents") return [agent("codex", "Codex"), agent("claude", "Claude Code"), agent("opencode", "OpenCode", { runtime: null })];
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

it("lists connected agents side by side, with nothing to choose or set", async () => {
  await show();
  expect(connected()).toEqual(["Codex", "Claude Code"]);
  expect(host.querySelectorAll(".assistant-agent-row button")).toHaveLength(0);
  expect(host.querySelector("input")).toBeNull();
});
