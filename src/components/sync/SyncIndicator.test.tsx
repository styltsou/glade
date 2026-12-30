import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { SyncFolder } from "@/types";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {}, isTauri: () => false }));

import { useStore } from "@/store";
import { SyncIndicator } from "./SyncIndicator";

const initial = useStore.getState();
const synced: SyncFolder = {
  provider: "google_drive", remote_id: "r0", remote_name: "Notes", state: "synced", last_synced: null, progress: null, message: null, deletions: null, skipped: [],
};
const onOpenChange = vi.fn();
let host: HTMLDivElement;
let root: Root;

const set = (folder: Partial<SyncFolder> | null) => act(async () => useStore.getState().setSyncFolder(folder && { ...synced, ...folder }));
const trigger = () => host.querySelector<HTMLButtonElement>("button");
const state = () => trigger()?.querySelector("[data-sync-state]")?.getAttribute("data-sync-state");
const popover = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');
const item = (name: string) => [...popover()!.querySelectorAll("button")].find((b) => b.textContent === name);
const open = () => act(async () => trigger()!.click());

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-29T12:00:00Z") });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  invoke.mockClear();
  onOpenChange.mockClear();
  useStore.setState({
    target: { kind: "folder", path: "/notes" },
    sync: { providers: [{ id: "google_drive", name: "Google Drive", configured: true, connecting: false, account: { id: "1", name: "Ada", email: "" } }], folder: null },
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><SyncIndicator onOpenChange={onOpenChange} /></TooltipProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  useStore.setState(initial, true);
});

it("shows nothing for a folder that doesn't sync", () => {
  expect(host.innerHTML).toBe("");
});

it("names the service and the state, without a native tooltip", async () => {
  const label = () => trigger()!.getAttribute("aria-label");
  const dot = () => !!trigger()!.querySelector(".rounded-full");
  await set({ last_synced: "2026-12-29T11:58:00Z" });
  expect([label(), state(), dot()]).toEqual(["Google Drive: synced 2 minutes ago", "synced", false]);
  await set({ state: "offline", last_synced: "2026-12-29T10:00:00Z" });
  expect([label(), state(), dot()]).toEqual(["Google Drive: offline, last synced 2 hours ago", "offline", false]);
  await set({ state: "signed_out" });
  expect([label(), dot()]).toEqual(["Google Drive: signed out", true]);
  await set({ state: "needs_review", deletions: { here: 20, there: 0, files_here: [], files_there: [] } });
  expect([label(), dot()]).toEqual(["Google Drive: waiting for your answer", true]);
  await set({ state: "error" });
  expect([label(), dot()]).toEqual(["Google Drive: couldn't sync", true]);
  await set({ state: "syncing", progress: { done: 12, total: 40 } });
  expect([label(), state(), dot()]).toEqual(["Google Drive: syncing 12 of 40 files", "syncing", false]);
  expect(host.querySelector("[title]")).toBeNull();
});

it("keeps a short pass in sight for a moment", async () => {
  await set({ state: "syncing" });
  await act(async () => vi.advanceTimersByTime(50));
  await set({});
  expect(state()).toBe("syncing");
  await act(async () => vi.advanceTimersByTime(500));
  expect(state()).toBe("syncing");
  await act(async () => vi.advanceTimersByTime(60));
  expect(state()).toBe("synced");
});

it("goes at once when the folder stops syncing, also from under its open popover", async () => {
  await set({ state: "syncing" });
  await open();
  expect(onOpenChange.mock.calls).toEqual([[true]]);
  await set(null);
  expect(trigger()).toBeNull();
  expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
});

it("opens to the details, and syncs now", async () => {
  await set({ last_synced: "2026-12-29T11:58:00Z", skipped: [{ path: "a:b", reason: "x" }] });
  await open();
  expect(popover()!.querySelector('[aria-live="polite"]')?.textContent).toBe("Synced");
  expect(popover()!.textContent).toContain("2 minutes ago");
  expect(popover()!.textContent).toContain("1 file left out.");
  await act(async () => item("Sync now")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_now");
  await set({ state: "syncing", progress: { done: 1, total: 2 } });
  expect(popover()!.textContent).toContain("1 of 2 files");
  expect(item("Sync now")!.disabled).toBe(true);
});

it("offers what each state needs, in Settings", async () => {
  await set({ state: "needs_review", deletions: { here: 0, there: 12, files_here: [], files_there: [] } });
  await open();
  expect(popover()!.textContent).toContain("This sync would delete 12 files in Google Drive.");
  expect(item("Sync now")).toBeUndefined();
  await act(async () => item("Review…")!.click());
  expect(useStore.getState().settingsOpen).toBe(true);
  expect(onOpenChange).toHaveBeenLastCalledWith(false);

  await act(async () => vi.advanceTimersByTime(500));
  await set({ state: "signed_out", message: "The sign-in has expired." });
  await open();
  expect(popover()!.textContent).toContain("The sign-in has expired.");
  await act(async () => item("Connect again")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_connect", { provider: "google_drive" });
});
