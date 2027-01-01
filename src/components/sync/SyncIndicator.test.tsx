import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MotionGlobalConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { SyncFolder, SyncOverview } from "@/types";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {}, isTauri: () => false }));

import { useStore } from "@/store";
import { useSyncMove } from "@/hooks/useSyncMove";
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
/** What isn't fading out. */
const here = (el: Element) => !el.closest("[inert]");
/** The text of what isn't fading out. */
const textOf = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll("[inert]").forEach((gone) => gone.remove());
  return copy.textContent!.trim();
};
const item = (name: string) => [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(here).find((el) => textOf(el) === name);
const texts = () => [...menu()!.querySelectorAll("p")].filter(here).map((p) => p.textContent);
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
  MotionGlobalConfig.skipAnimations = false;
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
  const dot = () => trigger()!.querySelector("[data-sync-state] > [data-shown] > span")!.className.match(/bg-(\w+)/)![1];
  await set({ last_synced: "2026-12-29T11:58:00Z" });
  expect([label(), state(), dot()]).toEqual(["Google Drive: synced 2 minutes ago", "synced", "emerald"]);
  await set({ state: "offline", last_synced: "2026-12-29T10:00:00Z" });
  expect([label(), state(), dot()]).toEqual(["Google Drive: offline, last synced 2 hours ago", "offline", "muted"]);
  await set({ state: "signed_out" });
  expect([label(), dot()]).toEqual(["Google Drive: signed out", "muted"]);
  await set({ state: "needs_review", deletions: { here: 20, there: 0, files_here: [], files_there: [] } });
  expect([label(), dot()]).toEqual(["Google Drive: needs review", "amber"]);
  await set({ state: "error" });
  expect([label(), dot()]).toEqual(["Google Drive: couldn't sync", "destructive"]);
  await set({ state: "syncing", progress: { done: 12, total: 40, bytes: 0, total_bytes: 0 } });
  expect([label(), state(), dot()]).toEqual(["Google Drive: syncing 12 of 40 files", "syncing", "amber"]);
  expect(trigger()!.querySelector("[data-sync-state] > [data-shown] > span")!.className).toContain("animate-[pulse");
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

it("doesn't show a pass that is over in a blink, but one that was asked for at once", async () => {
  await set({});
  await set({ state: "syncing" });
  await act(async () => vi.advanceTimersByTime(300));
  expect(state()).toBe("synced");
  await set({});
  await act(async () => vi.advanceTimersByTime(1000));
  expect(state()).toBe("synced");
  // A longer one shows, and then for long enough to be read.
  await set({ state: "syncing" });
  await act(async () => vi.advanceTimersByTime(450));
  expect(state()).toBe("syncing");
  await set({});
  expect(state()).toBe("syncing");
  await act(async () => vi.advanceTimersByTime(600));
  expect(state()).toBe("synced");
  // Resumed: right away.
  await set({ state: "paused" });
  await set({ state: "syncing" });
  expect(state()).toBe("syncing");
});

it("leaves when the folder stops syncing, and closes its open menu at once", async () => {
  await set({ state: "syncing" });
  await open();
  expect(onOpenChange.mock.calls).toEqual([[true]]);
  await set(null);
  // Only a picture on its way out.
  expect(trigger()!.closest("[inert]")).not.toBeNull();
  expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
  expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  // Turned on again before it was gone: the same button, without its menu.
  await set({});
  expect(trigger()!.closest("[inert]")).toBeNull();
  expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
  // Motion draws by the real clock, which the fake one of these tests has run ahead of.
  vi.useRealTimers();
  MotionGlobalConfig.skipAnimations = true;
  await set(null);
  await act(async () => new Promise<void>((done) => { setTimeout(done, 100); }));
  expect(trigger()).toBeNull();
});

it("says in a few words why it stopped to ask, and about signing in only what isn't plain", async () => {
  await set({ state: "needs_review", deletions: { here: 14, there: 1, files_here: [], files_there: [] }, last_synced: "2026-12-29T11:58:00Z" });
  await open();
  expect(texts()).toEqual(["15 files would be deleted", "Last synced 2 minutes ago"]);
  await set({ state: "signed_out", message: "Connect Google Drive as me@example.com to go on syncing." });
  expect(texts()).toEqual([]);
  await set({ state: "signed_out", stuck: true, message: "This folder syncs with another account." });
  expect(texts()).toEqual(["This folder syncs with another account."]);
});

it("opens to the details, and syncs by hand only after a failure", async () => {
  await set({ last_synced: "2026-12-29T11:58:00Z", skipped: [{ path: "a:b", reason: "x" }] });
  await open();
  expect(menu()!.querySelector('[aria-live="polite"]')?.textContent).toBe("Synced");
  expect(menu()!.textContent).not.toContain("ago");
  expect(menu()!.textContent).toContain("1 file left out.");
  expect(item("Try again")).toBeUndefined();
  await set({ state: "offline", last_synced: "2026-12-29T11:58:00Z", message: "Couldn't reach the service (timeout)" });
  expect(texts()).toEqual(["Last synced 2 minutes ago"]);
  // Nothing went wrong: changes only wait.
  expect(item("Try again")).toBeUndefined();
  await act(async () => item("Sync now")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_now");
  await set({ state: "error", last_synced: "2026-12-29T11:58:00Z", message: "Your cloud storage is full" });
  expect(texts()).toEqual(["Your cloud storage is full", "Last synced 2 minutes ago"]);
  expect(item("Sync now")).toBeUndefined();
  expect(item("Try again")).toBeDefined();
  await set({ state: "syncing", progress: { done: 1, total: 2, bytes: 99_400_000, total_bytes: 154_500_000 } });
  expect(menu()!.textContent).toContain("1 of 2 files");
  const bar = menu()!.querySelector('[role="progressbar"]')!;
  expect([bar.getAttribute("aria-valuenow"), bar.getAttribute("aria-valuetext")]).toEqual(["64", "1 of 2 files, 99 of 155 MB"]);
  expect(item("Try again")).toBeUndefined();
});

it("pauses and resumes, and shows it at once", async () => {
  await set({ state: "syncing" });
  await open();
  await act(async () => item("Pause syncing")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_pause", { paused: true });
  await set({ state: "paused", last_synced: "2026-12-29T11:58:00Z" });
  expect(trigger()!.getAttribute("aria-label")).toBe("Google Drive: paused");
  expect(textOf(menu()!.querySelector('[role="status"]')!)).toBe("Paused");
  expect(texts()).toEqual(["Last synced 2 minutes ago"]);
  expect(item("Try again")).toBeUndefined();
  await act(async () => item("Resume syncing")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_pause", { paused: false });
});

it("offers what each state needs, in Settings", async () => {
  await set({ state: "needs_review", deletions: { here: 0, there: 12, files_here: [], files_there: [] } });
  await open();
  expect(menu()!.textContent).toContain("12 files would be deleted");
  expect(item("Try again")).toBeUndefined();
  await act(async () => item("Review")!.click());
  expect(useStore.getState().settingsOpen).toBe(true);
  expect(onOpenChange).toHaveBeenLastCalledWith(false);

  await act(async () => vi.advanceTimersByTime(500));
  await set({ state: "signed_out", message: "The sign-in has expired." });
  await open();
  expect(menu()!.textContent).toContain("Signed out");
  await act(async () => item("Connect again")!.click());
  expect(invoke).toHaveBeenCalledWith("sync_connect", { provider: "google_drive" });
});

describe("after switching to another service", () => {
  const providers: SyncOverview["providers"] = [
    { id: "google_drive", name: "Google Drive", configured: true, connecting: false, account: null },
    { id: "dropbox", name: "Dropbox", configured: true, connecting: false, account: { id: "2", name: "Ada", email: "" } },
  ];
  const enabled = () => invoke.mock.calls.filter(([command]) => command === "sync_enable").map(([, args]) => args);
  const label = () => trigger()!.getAttribute("aria-label");
  let there: () => unknown;
  /** As the app does, with the indicator in it. */
  const App = () => { useSyncMove(); return <TooltipProvider><SyncIndicator onOpenChange={onOpenChange} /></TooltipProvider>; };

  beforeEach(async () => {
    there = () => [];
    invoke.mockImplementation(async (command) => {
      if (command === "sync_overview") return { providers, folder: useStore.getState().sync!.folder };
      if (command === "sync_remote_folders") return there();
      if (command === "sync_preview") return { same: 0, only_here: 1, only_there: 1, newer_here: 0, newer_there: 0, differing: [] };
      return null;
    });
    await act(async () => useStore.setState({ sync: { folder: null, providers } }));
    await act(async () => root.render(<App />));
  });
  afterEach(() => { invoke.mockImplementation(async () => null); });

  it("moves the folder by itself, and just shows it syncing", async () => {
    await set({ state: "signed_out", message: "Connect Google Drive to go on syncing." });
    expect(enabled()).toEqual([{ provider: "dropbox", remoteId: null }]);
    expect([label(), state()]).toEqual(["Dropbox: syncing", "syncing"]);
    await open();
    expect(menu()!.textContent).not.toContain("Google Drive");
    expect([...menu()!.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent!.trim())).toEqual(["Pause syncing", "Sync settings"]);
  });

  it("leaves a paused folder until it is resumed", async () => {
    await set({ state: "paused" });
    expect([label(), enabled()]).toEqual(["Dropbox: paused", []]);
    await set({ state: "syncing" });
    expect(enabled()).toEqual([{ provider: "dropbox", remoteId: null }]);
  });

  it("asks when a different folder of its name is there", async () => {
    there = () => [{ id: "id:1", name: "Notes" }];
    await set({ state: "signed_out" });
    await act(async () => vi.advanceTimersByTime(1000));
    expect([label(), enabled()]).toEqual(["Dropbox: needs review", []]);
    await open();
    expect(menu()!.textContent).toContain("Dropbox already has this folder");
    await act(async () => vi.advanceTimersByTime(300_000));
    expect(invoke.mock.calls.filter(([command]) => command === "sync_preview")).toHaveLength(1);
    await act(async () => item("Review")!.click());
    expect(useStore.getState().settingsOpen).toBe(true);
  });

  it("says what went wrong and tries again", async () => {
    there = () => { throw "Couldn't reach the service (timeout)"; };
    await set({ state: "signed_out" });
    await act(async () => vi.advanceTimersByTime(1000));
    expect([label(), enabled()]).toEqual(["Dropbox: couldn't sync", []]);
    await open();
    expect(menu()!.textContent).toContain("Couldn't reach the service (timeout)");
    await act(async () => item("Try again")!.click());
    expect(enabled()).toEqual([]);
    there = () => [];
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(enabled()).toEqual([{ provider: "dropbox", remoteId: null }]);
  });
});
