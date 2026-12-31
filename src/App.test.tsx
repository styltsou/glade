// Windows share one backend: what it sends to one must not reach the others.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Target } from "@/types";

type Listener = { event: string; label: string | null; handler: (e: { payload: unknown }) => void };
const listeners: Listener[] = [];

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<object>()),
  invoke: vi.fn(async (command: string) => (command === "list_vault" ? [] : null)),
}));
vi.mock("@tauri-apps/api/path", () => ({ homeDir: async () => "/home/me" }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ label: "main", onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: Listener["handler"], options?: { target?: string }) => {
    const listener = { event, label: options?.target ?? null, handler };
    listeners.push(listener);
    return () => void listeners.splice(listeners.indexOf(listener), 1);
  },
}));
// Only the listeners matter here, not what the window draws.
vi.mock("@/components/WelcomeHome", () => ({ WelcomeHome: () => null }));
vi.mock("@/components/Onboarding", () => ({ Onboarding: () => null }));
vi.mock("@/components/TitleBar", () => ({ TitleBar: () => null }));
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/PaneArea", () => ({ PaneArea: () => null }));
vi.mock("@/components/RootMissing", () => ({ RootMissing: () => null }));
vi.mock("@/components/WindowResizeHandles", () => ({ WindowResizeHandles: () => null }));
vi.mock("@/components/FolderSwitcher", () => ({ FolderSwitcher: () => null }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/components/Editor", () => ({}));
vi.mock("@/lib/showWindow", () => ({ showWindowOnce: async () => {} }));

const { default: App } = await import("@/App");
const { useStore } = await import("@/store");

/** As Tauri delivers `emit_to`: to that window's listeners, and to any that named no window. */
const emitTo = (label: string, event: string, payload?: unknown) =>
  act(async () => {
    for (const l of [...listeners]) if (l.event === event && (l.label === null || l.label === label)) l.handler({ payload });
  });

const controlPlane: Target = { kind: "folder", path: "/code/control-plane" };
const docs: Target = { kind: "folder", path: "/code/control-plane-site/docs" };

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await emitTo("main", "workspace-changed", controlPlane);
});
afterEach(() => { act(() => root.unmount()); host.remove(); listeners.length = 0; });

it("keeps its folder when another window opens one", async () => {
  expect(useStore.getState().target).toEqual(controlPlane);
  await emitTo("w-1", "workspace-changed", docs);
  expect(useStore.getState().target).toEqual(controlPlane);
});

it("ignores what happens to another window's folder", async () => {
  const before = useStore.getState();
  await emitTo("w-1", "root-removed");
  await emitTo("w-1", "watch-unavailable");
  await emitTo("w-1", "assets-changed");
  await emitTo("w-1", "external-change", { path: "/elsewhere/a.md", kind: "modified" });
  await emitTo("w-1", "show-file", "/elsewhere/a.md");
  await act(async () => { await new Promise((done) => setTimeout(done, 60)); });
  const after = useStore.getState();
  expect(after).toMatchObject({ rootMissing: false, pollExternal: false, externalEvent: null });
  expect(after.assetsVersion).toBe(before.assetsVersion);
  expect(after.tabsState).toEqual(before.tabsState);

  await emitTo("main", "root-removed");
  expect(useStore.getState().rootMissing).toBe(true);
});

it("names its window in every listener but those meant for all", () => {
  const forAll = listeners.filter((l) => l.label === null).map((l) => l.event);
  expect(forAll.filter((event) => event !== "assistant-install")).toEqual(["sync-accounts"]);
});
