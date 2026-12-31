import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { SyncFolder, SyncOverview } from "@/types";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {}, isTauri: () => false }));

import { useStore } from "@/store";
import { SyncIndicator } from "./SyncIndicator";

const initial = useStore.getState();
const synced: SyncFolder = {
  provider: "google_drive", remote_id: "r0", remote_name: "Notes", state: "synced", last_synced: null, progress: null, message: null, stuck: false, deletions: null, skipped: [],
};
const onOpenChange = vi.fn();
let host: HTMLDivElement;
let root: Root;

const set = (folder: Partial<SyncFolder> | null) => act(async () => useStore.getState().setSyncFolder(folder && { ...synced, ...folder }));
const trigger = () => host.querySelector<HTMLButtonElement>("button");
const state = () => trigger()?.querySelector("[data-sync-state]")?.getAttribute("data-sync-state");
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const item = (name: string) => [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent!.trim() === name);
const disabled = (name: string) => item(name)!.getAttribute("aria-disabled") === "true";
const open = () => act(async () => void trigger()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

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
  const dot = () => trigger()!.querySelector("[data-sync-state]")!.className.match(/bg-(\w+)/)![1];
  await set({ last_synced: "2026-12-29T11:58:00Z" });
  expect([label(), state(), dot()]).toEqual(["Google Drive: synced 2 minutes ago", "synced", "emerald"]);
  await set({ state: "offline", last_synced: "2026-12-29T10:00:00Z" });
  expect([label(), state(), dot()]).toEqual(["Google Drive: offline, last synced 2 hours ago", "offline", "muted"]);
  await set({ state: "signed_out" });
  expect([label(), dot()]).toEqual(["Google Drive: signed out", "amber"]);
  await set({ state: "needs_review", deletions: { here: 20, there: 0, files_here: [], files_there: [] } });
  expect([label(), dot()]).toEqual(["Google Drive: waiting for your answer", "amber"]);
  await set({ state: "error" });
  expect([label(), dot()]).toEqual(["Google Drive: couldn't sync", "destructive"]);
  await set({ state: "syncing", progress: { done: 12, total: 40, bytes: 0, total_bytes: 0 } });
  expect([label(), state(), dot()]).toEqual(["Google Drive: syncing 12 of 40 files", "syncing", "amber"]);
  expect(trigger()!.querySelector("[data-sync-state]")!.className).toContain("animate-pulse");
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

it("goes at once when the folder stops syncing, also from under its open menu", async () => {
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
  expect(menu()!.querySelector('[aria-live="polite"]')?.textContent).toBe("Synced");
  expect(menu()!.textContent).toContain("2 minutes ago");
  expect(menu()!.textContent).toContain("1 file left out.");
  await act(async () => item("Sync now")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_now");
  await set({ state: "syncing", progress: { done: 1, total: 2, bytes: 99_400_000, total_bytes: 154_500_000 } });
  expect(menu()!.textContent).toContain("1 of 2 files");
  const bar = menu()!.querySelector('[role="progressbar"]')!;
  expect([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuetext")]).toEqual(["64", "1 of 2 files, 99 of 155 MB"]);
  expect(disabled("Sync now")).toBe(true);
});

it("pauses and resumes, and shows it at once", async () => {
  await set({ state: "syncing" });
  await open();
  await act(async () => item("Pause syncing")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_pause", { paused: true });
  await set({ state: "paused", last_synced: "2026-12-29T11:58:00Z" });
  expect(trigger()!.getAttribute("aria-label")).toBe("Google Drive: paused");
  expect(menu()!.querySelector('[role="status"]')!.textContent).toBe("Paused");
  expect(menu()!.querySelector("[data-sync-state]")!.getAttribute("data-sync-state")).toBe("paused");
  expect(menu()!.textContent).toContain("Changes wait until you resume.Last synced 2 minutes ago.");
  expect(disabled("Sync now")).toBe(true);
  await act(async () => item("Resume syncing")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_pause", { paused: false });
});

it("offers what each state needs, in Settings", async () => {
  await set({ state: "needs_review", deletions: { here: 0, there: 12, files_here: [], files_there: [] } });
  await open();
  expect(menu()!.textContent).toContain("This sync would delete 12 files in Google Drive.");
  expect(item("Sync now")).toBeUndefined();
  await act(async () => item("Review")!.click());
  expect(useStore.getState().settingsOpen).toBe(true);
  expect(onOpenChange).toHaveBeenLastCalledWith(false);

  await act(async () => vi.advanceTimersByTime(500));
  await set({ state: "signed_out", message: "The sign-in has expired." });
  await open();
  expect(menu()!.textContent).toContain("The sign-in has expired.");
  await act(async () => item("Connect again")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_connect", { provider: "google_drive" });
});

it("goes on at the service Glade uses now, whether it was left behind or paused", async () => {
  const providers: SyncOverview["providers"] = [
    { id: "google_drive", name: "Google Drive", configured: true, connecting: false, account: null },
    { id: "dropbox", name: "Dropbox", configured: true, connecting: false, account: { id: "2", name: "Ada", email: "" } },
  ];
  let there: unknown[] = [];
  invoke.mockImplementation(async (command) => command === "sync_overview" ? { providers, folder: useStore.getState().sync!.folder }
    : command === "sync_remote_folders" ? there
    : command === "sync_preview" ? { same: 0, only_here: 1, only_there: 1, newer_here: 0, newer_there: 0, differing: [] } : null);
  await act(async () => useStore.setState({ sync: { folder: null, providers } }));
  await set({ state: "signed_out", message: "Connect Google Drive to go on syncing." });
  expect([trigger()!.getAttribute("aria-label"), state()]).toEqual(["Dropbox: this folder isn't syncing yet", "signed_out"]);
  await open();
  expect(menu()!.textContent).toContain("This folder last synced with Google Drive.");
  expect(item("Connect again")).toBeUndefined();
  await act(async () => item("Pause syncing")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_pause", { paused: true });

  await set({ state: "paused" });
  expect([trigger()!.getAttribute("aria-label"), state()]).toEqual(["Dropbox: paused", "paused"]);
  await act(async () => item("Resume syncing")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_enable", { provider: "dropbox", remoteId: null });
  expect(invoke).not.toHaveBeenCalledWith("sync_pause", { paused: false });
  expect(useStore.getState().settingsOpen).toBe(false);

  // Mixing two folders is for the user to decide.
  invoke.mockClear();
  there = [{ id: "id:1", name: "notes" }];
  await set({ state: "signed_out" });
  await act(async () => item("Sync with Dropbox")!.click());
  expect(useStore.getState().syncMerge).toMatchObject({ root: "/notes", remoteId: "id:1" });
  expect(invoke).not.toHaveBeenCalledWith("sync_enable", expect.anything());
  await act(async () => useStore.getState().setSettingsOpen(true));
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
  invoke.mockImplementation(async () => null);
});
