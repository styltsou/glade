import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStore } from "@/store";
import type { SyncFolder, SyncOverview } from "@/types";
import { FolderMenu } from "./FolderMenu";

const initial = useStore.getState();
let root: Root;
let host: HTMLElement;
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

async function render(element: JSX.Element, target: ReturnType<typeof useStore.getState>["target"]) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ target });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(element));
}

/** The labels in the opened menu, without their shortcuts. */
async function items() {
  await act(async () => void host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  return [...document.querySelectorAll('[role="menuitem"]')].map((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelector('[data-slot="dropdown-menu-shortcut"]')?.remove();
    return copy.textContent!.trim();
  });
}

const folder = { kind: "folder", path: "/home/me/Notes" } as const;

it("keeps the folder menu to the folder, by name", async () => {
  await render(<FolderMenu />, folder);
  expect(await items()).toEqual([
    "Folder overview", "Open graph", "Open calendar", "Today's daily note", "Pin “Notes”", "Reveal in file manager", "Switch folder", "Close “Notes”",
  ]);
});

it("offers to sync a folder that doesn't yet, also before any service is set up", async () => {
  const sync = (configured: boolean, folder: SyncFolder | null): SyncOverview => ({
    providers: [{ id: "google_drive", name: "Google Drive", configured, connecting: false, account: null }], folder,
  });
  const synced: SyncFolder = { provider: "google_drive", remote_id: "r0", remote_name: "Notes", state: "synced", last_synced: null, progress: null, message: null, stuck: false, deletions: null, skipped: [] };
  await render(<FolderMenu />, folder);
  await act(async () => useStore.setState({ sync: sync(true, synced) }));
  expect(await items()).not.toContain("Sync this folder");
  await act(async () => useStore.setState({ sync: sync(false, null) }));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent!.includes("Sync this folder"))!;
  await act(async () => item.click());
  expect(useStore.getState().settingsOpen).toBe(true);
});

it("has no folder menu without a folder", async () => {
  await render(<FolderMenu />, { kind: "file", path: "/home/me/a.md" });
  expect(host.querySelector("button")).toBeNull();
});

it("draws its icons in the chosen style", async () => {
  useStore.setState({ iconStyle: "rich" });
  await render(<FolderMenu />, folder);
  await items();
  await act(async () => useStore.setState({ sync: { providers: [], folder: null } }));
  const icons = () => [...document.querySelectorAll('[role="menuitem"] svg')];
  expect(icons().map((el) => el.getAttribute("data-action"))).toEqual([
    "folder-overview", "open-graph", "open-calendar", "daily-note", "pin-folder", "reveal-folder", "sync-folder", "open-folder", "close-folder",
  ]);
  await act(async () => useStore.setState({ iconStyle: "minimal" }));
  expect(icons().every((el) => el.classList.contains("lucide"))).toBe(true);
});
