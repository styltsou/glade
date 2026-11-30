import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ModelPicker } from "./ModelPicker";
import type { AgentOption } from "@/lib/assistant";
import codexIcon from "@/assets/agents/codex.svg";
import type { AgentInfo } from "@/lib/assistantAgents";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/components/SettingsDialog", () => ({ openAISettings: vi.fn() }));

it("lists models by agent and selects an agent and model together without a prompt", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  const model = (name: string): AgentOption => ({ id: "model", name: "Model", category: "model", type: "select", currentValue: name, options: [{ value: name, name }] });
  vi.mocked(invoke).mockResolvedValue([model("Small")]);
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const select = vi.fn();
  const effortSelect = vi.fn();
  const effort: AgentOption = { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "medium", options: [{ value: "medium", name: "Medium", description: "Hidden description" }, { value: "low", name: "Low" }] };
  try {
    await act(async () => root.render(<ModelPicker agents={[{ id: "codex" }, { id: "opencode" }] as AgentInfo[]} agent="codex" options={[model("Luna"), effort]} disabled={false} onSelect={select} onEffort={effortSelect} />));
    const trigger = host.querySelector<HTMLButtonElement>("button")!;
    expect(trigger.textContent).toContain("Luna");
    expect(trigger.textContent).toContain("Medium");
    expect(trigger.querySelector("img")?.getAttribute("src")).toBe(codexIcon);
    await act(async () => trigger.click());
    expect(document.body.textContent).toContain("Codex");
    expect(document.body.textContent).toContain("OpenCode");
    expect(document.body.textContent).not.toContain("Hidden description");
    const small = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent === "Small")!;
    expect(small).toBeDefined();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true })));
    expect(document.activeElement).toBe(small);
    expect(document.querySelector('input[type="search"]')).toBeNull();
    await act(async () => small.click());
    expect(select).toHaveBeenCalledWith("opencode", { id: "model", value: "Small" });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("assistant_agent_options", { provider: "opencode" });
    await act(async () => trigger.click());
    const effortControl = document.querySelector<HTMLButtonElement>('button[aria-label="Thinking effort"]')!;
    await act(async () => effortControl.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    const low = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent === "Low")!;
    await act(async () => low.click());
    expect(effortSelect).toHaveBeenCalledWith("effort", "low");
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
    if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
