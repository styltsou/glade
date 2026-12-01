import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "@/store";
import { useAssistant } from "@/store/assistant";
import { TooltipProvider } from "@/components/ui/tooltip";
import AssistantPanel from "./AssistantPanel";

vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<typeof import("@tauri-apps/api/core")>(), invoke: vi.fn() }));
vi.mock("@/components/SettingsDialog", () => ({ openAISettings: vi.fn() }));

it("keeps progress visible after streamed text and completed steps, and lets the model picker open", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockImplementation(async (command) => {
    switch (command) {
      case "assistant_status": return { agent: "codex", available: true, supported: true };
      case "assistant_agents": return [{ id: "codex", installed: true, supported: true, auth: "signed-in" }];
      case "assistant_warm": return true;
      case "assistant_session_options": return [{ id: "model", category: "model", currentValue: "luna", options: [{ value: "luna", name: "Luna" }] }];
      case "assistant_chats_list": return [];
      default: return null;
    }
  });
  const scope = "folder:/panel-test";
  useStore.setState({ target: { kind: "folder", path: "/panel-test" }, entries: [], activeNote: null });
  const message = { id: "answer", role: "assistant" as const, text: "I found the plan.", state: "incomplete" as const, tools: [{ id: "command", kind: "execute", status: "completed", at: 21 }] };
  useAssistant.setState({ chats: { [scope]: { id: "chat", messages: [message] } }, runs: { [scope]: { id: "answer", conversation: "chat", activity: "Working…" } }, optionDefaults: {} });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TooltipProvider><AssistantPanel scope={scope} /></TooltipProvider>));
    expect(host.textContent).toContain("I found the plan.");
    expect(host.textContent).toContain("Ran a command");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Working…");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Select model and effort"]')!.click());
    expect(document.body.textContent).toContain("Change model or effort after this response finishes");
    expect(document.querySelector<HTMLButtonElement>('[role="option"]')?.disabled).toBe(true);
    expect(invoke).not.toHaveBeenCalledWith("assistant_stop", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("assistant_set_session_option", expect.anything());
    await act(async () => useAssistant.setState({ runs: { [scope]: { id: "answer", conversation: "chat", activity: "Finishing up…" } } }));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Finishing up…");
    await act(async () => useAssistant.setState({ runs: {} }));
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector('[aria-label="Send message"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount()); host.remove();
    useAssistant.setState({ chats: {}, runs: {} });
    useStore.setState({ target: null });
    vi.unstubAllGlobals();
  }
});
