// With AI left out of a build, no AI entry point shows and the panel can't open.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/lib/features", () => ({ AI_ENABLED: false }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

const { useStore } = await import("@/store");
const { useAssistant } = await import("@/store/assistant");
const { slashCommandsList } = await import("@/components/editor/SlashCommands");
const { SettingsDialog, openAISettings } = await import("@/components/SettingsDialog");
const { ShortcutsDialog, openShortcuts } = await import("@/components/ShortcutsDialog");
const { TooltipProvider } = await import("@/components/ui/tooltip");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("keeps the assistant panel closed, including a panel saved as open", async () => {
  useAssistant.getState().toggle();
  useAssistant.getState().setOpen(true);
  expect(useAssistant.getState().open).toBe(false);
  localStorage.setItem("glade-assistant-v1", JSON.stringify({ state: { open: true, width: 420 }, version: 1 }));
  await useAssistant.persist.rehydrate();
  expect(useAssistant.getState()).toMatchObject({ open: false, width: 420 });
});

it("leaves AI out of slash commands, settings and the shortcuts list", async () => {
  expect(slashCommandsList.some((item) => item.command === "assistant")).toBe(false);
  await act(async () => root.render(<TooltipProvider><SettingsDialog /><ShortcutsDialog /></TooltipProvider>));
  await act(async () => openAISettings());
  const settings = document.body.textContent!;
  expect(settings).toContain("Theme");
  expect([...document.querySelectorAll('[role="tablist"][aria-label="Settings sections"] [role="tab"]')].map((tab) => tab.textContent)).toEqual(["Appearance", "Notes"]);
  expect(settings).not.toContain("Agents");
  await act(async () => useStore.getState().setSettingsOpen(false));
  await act(async () => openShortcuts());
  expect(document.body.textContent).toContain("Keyboard shortcuts");
  expect(document.body.textContent).not.toMatch(/AI assistant|Ask AI/);
});
