import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SyncFolder, SyncOverview } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useStore } from "@/store";

const initial = useStore.getState();
const folder = (state: SyncFolder["state"], remote_name = "Notes"): SyncFolder => ({
  provider: "google_drive", remote_id: remote_name, remote_name, state, last_synced: null, progress: null, message: null, stuck: false, deletions: null, skipped: [],
});
const overview = (open: SyncFolder | null, connected = true): SyncOverview => ({
  providers: [{ id: "google_drive", name: "Google Drive", configured: true, connecting: false, account: connected ? { id: "1", name: "Ada", email: "ada@example.com" } : null }],
  folder: open,
});
/** Answers held back until the test gives them. */
function held() {
  const answers: ((value: SyncOverview) => void)[] = [];
  invoke.mockImplementation((command: string) => (command === "sync_overview" ? new Promise((resolve) => answers.push(resolve)) : Promise.resolve([])));
  return answers;
}
const sync = () => useStore.getState().sync;

beforeEach(() => {
  useStore.setState(initial, true);
  invoke.mockReset();
});
afterEach(() => useStore.setState(initial, true));

it("shows no sync, quietly, where the backend has none", async () => {
  invoke.mockRejectedValue("Command sync_overview not found");
  await useStore.getState().loadSync();
  expect(sync()).toBeNull();
});

it("isn't saved with the settings", async () => {
  invoke.mockResolvedValue(overview(folder("synced")));
  await useStore.getState().loadSync();
  expect(sync()?.folder?.state).toBe("synced");
  expect(JSON.parse(localStorage.getItem("glade-store")!).state).not.toHaveProperty("sync");
});

it("reads again for the folder a window opens, and drops what was asked for the last one", async () => {
  const answers = held();
  useStore.setState({ target: { kind: "folder", path: "/old" }, sync: overview(folder("synced", "Old")) });
  const old = useStore.getState().loadSync();
  void useStore.getState().applyTarget({ kind: "folder", path: "/new" });
  // The old folder's status never shows under the new one.
  expect(sync()).toEqual(overview(null));
  expect(answers).toHaveLength(2);
  answers[1](overview(folder("synced", "New")));
  answers[0](overview(folder("synced", "Old")));
  await old;
  await vi.waitFor(() => expect(sync()?.folder?.remote_name).toBe("New"));
});

it("keeps an event that came while the overview was on its way", async () => {
  const answers = held();
  const load = useStore.getState().loadSync();
  useStore.getState().setSyncFolder(folder("synced"));
  answers[0](overview(folder("syncing")));
  await load;
  expect(sync()?.folder?.state).toBe("synced");
  expect(sync()?.providers).toHaveLength(1);
  useStore.getState().setSyncFolder(null);
  expect(sync()?.folder).toBeNull();
});

it("shows a sign-in as waiting at once, and keeps why it failed unless it was cancelled", async () => {
  let refuse = (_: string) => {};
  invoke.mockImplementation((command: string) => (command === "sync_connect" ? new Promise((_, reject) => { refuse = reject; }) : Promise.resolve(overview(null, false))));
  await useStore.getState().loadSync();

  let done = useStore.getState().connectSync("google_drive");
  expect(sync()?.providers[0].connecting).toBe(true);
  refuse("Access wasn't allowed");
  await done;
  expect(sync()?.providers[0].connecting).toBe(false);
  expect(useStore.getState().syncSignInError).toEqual({ provider: "google_drive", message: "Access wasn't allowed" });

  done = useStore.getState().connectSync("google_drive");
  expect(useStore.getState().syncSignInError).toBeNull();
  refuse("Sign-in was cancelled");
  await done;
  expect(useStore.getState().syncSignInError).toBeNull();
});

it("reads the overview again after a change, also one that failed", async () => {
  invoke.mockImplementation(async (command: string) => {
    if (command === "sync_enable") throw "Your cloud storage is full";
    return overview(null);
  });
  await expect(useStore.getState().enableSync("google_drive", null)).rejects.toBe("Your cloud storage is full");
  expect(invoke.mock.calls).toEqual([["sync_enable", { provider: "google_drive", remoteId: null }], ["sync_overview"]]);
});
