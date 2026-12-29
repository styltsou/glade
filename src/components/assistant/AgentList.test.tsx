import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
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
    await act(async () => root.render(<TooltipProvider><AgentList selected="antigravity" /></TooltipProvider>));
    expect(host.textContent).toContain("Sign-in status unknown");
    const signIn = [...host.querySelectorAll("button")].find((button) => button.textContent === "Sign in");
    expect(signIn).toBeDefined();
    await act(async () => signIn!.click());
    expect(invoke).toHaveBeenCalledWith("assistant_sign_in", { agent: "antigravity", method: "glade-terminal-login" });
    expect(host.textContent).toContain("Finish signing in in the terminal");
  } finally {
    await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();
  }
});
