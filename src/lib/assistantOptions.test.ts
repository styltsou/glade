import { expect, it, vi } from "vitest";
import { restoreAgentOptions, type AgentOption } from "./assistant";

it("restores the model before its dependent effort and refuses unavailable choices", async () => {
  const model: AgentOption = { id: "model", name: "Model", category: "model", type: "select", currentValue: "large", options: [{ value: "large", name: "Large" }, { value: "luna", name: "Luna" }] };
  const effort: AgentOption = { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "medium", name: "Medium" }] };
  const set = vi.fn(async (id: string, value: string) => id === "model" ? [{ ...model, currentValue: value }, effort] : [{ ...model, currentValue: "luna" }, { ...effort, currentValue: value }]);
  await restoreAgentOptions([effort, model], { effort: "medium", model: "luna" }, set);
  expect(set.mock.calls).toEqual([["model", "luna"], ["effort", "medium"]]);
  await expect(restoreAgentOptions([model], { model: "gone" }, set)).rejects.toThrow("no longer available");
});
