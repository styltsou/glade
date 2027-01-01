import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { SyncPreview, SyncFolder, SyncOverview, SyncRemoteFolder } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
const openDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {}, isTauri: () => false }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));
vi.mock("@/components/assistant/AssistantSettings", () => ({ AssistantSettings: () => null }));

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { openSyncSettings, SettingsDialog } from "@/components/SettingsDialog";
import { useStore } from "@/store";

const initial = useStore.getState();
const synced: SyncFolder = {
  provider: "google_drive", remote_id: "r0", remote_name: "Notes", state: "synced", last_synced: new Date().toISOString(), progress: null, message: null, stuck: false, deletions: null, skipped: [],
};
const account = { id: "1", name: "Ada", email: "ada@example.com" };
let overview: SyncOverview;
let remotes: SyncRemoteFolder[];
let preview: SyncPreview;
let host: HTMLDivElement;
let root: Root;

function setUp(provider: Partial<SyncOverview["providers"][number]>, folder: Partial<SyncFolder> | null = null) {
  overview = {
    providers: [{ id: "google_drive", name: "Google Drive", configured: true, connecting: false, account: null, ...provider }],
    folder: folder && { ...synced, ...folder },
  };
}
async function show(path: string | null = "/home/me/Notes") {
  await act(async () => useStore.setState({ target: path ? { kind: "folder", path } : null }));
  await act(async () => useStore.getState().loadSync());
  await act(async () => openSyncSettings());
}
const panel = () => document.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')!;
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll("button")];
const button = (name: string, scope?: ParentNode) => buttons(scope).find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const setup = () => panel().querySelector('[aria-label="Choose the folder to sync with"]:not([inert])');
/** One of the folders to pick from, or its texts. */
const choices = () => buttons(setup()!).map((b) => b.textContent);
const choose = (name: string) => act(async () => buttons(setup()!).find((b) => b.textContent!.startsWith(name))!.click());
const sync = () => button("Sync this folder", panel())!;
const click = (name: string, scope?: ParentNode) => act(async () => button(name, scope)!.click());
const calls = (command: string) => invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const field = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent === label)!.control as HTMLInputElement;
const type = (label: string, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(label), text);
  field(label).dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => panel().querySelector("form")!.requestSubmit());
const confirm = (name: string) => click(name, document.querySelector('[role="alertdialog"]')!);

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  remotes = [];
  preview = { same: 0, only_here: 0, only_there: 0, newer_here: 0, newer_there: 0, differing: [] };
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "sync_overview") return overview;
    if (command === "sync_remote_folders") return remotes;
    if (command === "sync_preview") return preview;
    return null;
  });
  openDialog.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><SettingsDialog /><ConfirmDialog /></TooltipProvider>));
});
afterEach(async () => {
  await act(async () => useStore.getState().setSettingsOpen(false));
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

it("has no Sync section where the backend has no sync", async () => {
  invoke.mockRejectedValue("Command sync_overview not found");
  await show();
  expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).not.toContain("Sync");
  expect(document.querySelector('[role="tab"][data-state="active"]')?.textContent).toBe("Appearance");
});

describe("accounts", () => {
  it("asks for the user's own keys where the build has none, and connects with them", async () => {
    setUp({ configured: false });
    const answer = invoke.getMockImplementation()!;
    let refusal: string | null = "That isn't a client ID.";
    invoke.mockImplementation(async (command: string) => {
      if (command !== "sync_set_keys") return answer(command);
      if (refusal) throw refusal;
      Object.assign(overview.providers[0], { configured: true, own_key: "id-1" });
    });
    await show();
    expect(document.activeElement?.textContent).toBe("Sync");
    expect(panel().textContent).toContain("Needs keys from Google Drive, free to get");
    expect(button("Connect")).toBeUndefined();
    await click("Add keys for Google Drive");
    expect(button("Save and connect")!.disabled).toBe(true);
    await type("Client ID", " id-1 ");
    await type("Client secret", "hush");
    expect(field("Client secret").type).toBe("password");
    await submit();
    expect(calls("sync_set_keys")).toEqual([{ provider: "google_drive", clientId: "id-1", secret: "hush" }]);
    expect(panel().querySelector('form [role="alert"]')?.textContent).toBe("That isn't a client ID.");
    expect(calls("sync_connect")).toHaveLength(0);

    refusal = null;
    await submit();
    expect(calls("sync_connect")).toEqual([{ provider: "google_drive" }]);
    // It shrinks away, and can't be sent again meanwhile.
    expect(panel().querySelector("form")!.closest("[inert]")).not.toBeNull();
    await vi.waitFor(() => expect(panel().querySelector("form")).toBeNull());
  });

  it("changes and removes the user's own keys, but doesn't offer that for the build's", async () => {
    setUp({});
    await show();
    expect(button("Change keys for Google Drive")).toBeUndefined();
    overview.providers = [{ id: "dropbox", name: "Dropbox", configured: true, own_key: "abc", connecting: false, account: null }];
    await act(async () => useStore.getState().loadSync());
    await click("Change keys for Dropbox");
    expect(field("App key").value).toBe("abc");
    expect(panel().querySelectorAll("form input")).toHaveLength(1);
    await type("App key", "def");
    await submit();
    expect(calls("sync_set_keys")).toEqual([{ provider: "dropbox", clientId: "def", secret: "" }]);
    await click("Change keys for Dropbox");
    await click("Remove keys");
    await confirm("Cancel");
    expect(calls("sync_remove_keys")).toHaveLength(0);
    await click("Remove keys", panel());
    await confirm("Remove keys");
    expect(calls("sync_remove_keys")).toEqual([{ provider: "dropbox" }]);
  });

  it("keeps an account whose keys are gone, and goes on once they are back", async () => {
    setUp({ account, configured: false }, { state: "signed_out", message: "Google Drive needs keys first." });
    await show();
    expect(button("Disconnect")).toBeUndefined();
    expect(calls("sync_remote_folders")).toHaveLength(0);
    await click("Add keys for Google Drive");
    await type("Client ID", "id-1");
    await type("Client secret", "hush");
    await submit();
    expect(calls("sync_set_keys")).toHaveLength(1);
    expect(calls("sync_connect")).toHaveLength(0);
  });

  it("signs in, waits for the browser, and can be cancelled without an error", async () => {
    setUp({});
    let refuse = (_: string) => {};
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((command: string) => {
      if (command === "sync_connect") return new Promise((_, reject) => { refuse = reject; });
      if (command === "sync_cancel_connect") refuse("Sign-in was cancelled");
      return answer(command);
    });
    await show();
    expect(panel().textContent).not.toContain("Current folder");
    await click("Connect");
    expect(calls("sync_connect")).toEqual([{ provider: "google_drive" }]);
    expect(panel().textContent).toContain("Finish signing in in your browser");
    await click("Cancel");
    expect(button("Connect")).toBeDefined();
    expect(panel().querySelector('[role="alert"]')).toBeNull();

    await click("Connect");
    await act(async () => refuse("Access wasn't allowed"));
    expect(panel().querySelector('[role="alert"]')?.textContent).toBe("Access wasn't allowed");
  });

  it("disconnects only once confirmed", async () => {
    setUp({ account });
    await show();
    expect(panel().textContent).toContain("ada@example.com");
    expect(panel().querySelector(".assistant-agent-name .assistant-agent-state")?.textContent).toBe("Connected");
    expect(panel().textContent).not.toContain("·");
    await click("Disconnect", panel());
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("stay on this computer and in Google Drive");
    expect(document.querySelector('[role="alertdialog"] [data-variant="destructive"]')?.textContent).toBe("Disconnect");
    await confirm("Cancel");
    expect(calls("sync_disconnect")).toHaveLength(0);
    await click("Disconnect", panel());
    await confirm("Disconnect");
    expect(calls("sync_disconnect")).toEqual([{ provider: "google_drive" }]);
  });
});

describe("the open folder", () => {
  it("can't be turned on before a service is connected", async () => {
    setUp({});
    await show();
    expect(panel().textContent).toContain("Not connected");
    expect(sync()).toBeUndefined();
    // Nor right after it was turned off while signed out.
    await act(async () => useStore.getState().setSyncFolder({ ...synced, state: "signed_out" }));
    expect(sync().getAttribute("aria-checked")).toBe("true");
    await act(async () => useStore.getState().setSyncFolder(null));
    expect([...panel().querySelectorAll('[role="switch"]')].filter((s) => !s.closest("[inert]"))).toEqual([]);
  });

  it("just makes a folder there when there is none to choose", async () => {
    setUp({ account });
    await show();
    expect(panel().textContent).toContain("Keeps its files the same in Google Drive, except hidden ones.");
    await click("Sync this folder");
    expect(calls("sync_enable")).toEqual([{ provider: "google_drive", remoteId: null }]);
  });

  it("shows the setup only once turned on, and syncs nothing before a folder is picked", async () => {
    setUp({ account });
    remotes = [{ id: "r0", name: "Recipes" }, { id: "r1", name: "Notes" }];
    await show();
    expect(setup()).toBeNull();
    expect(panel().textContent).not.toContain("Recipes");
    await click("Sync this folder");
    expect(sync().getAttribute("aria-checked")).toBe("true");
    expect(choices()).toEqual(["NotesHas the same name as this folder", "A new folderMakes “Notes” in Google Drive", "Recipes", "Cancel"]);
    await click("Cancel");
    expect(setup()).toBeNull();
    expect(sync().getAttribute("aria-checked")).toBe("false");
    await click("Sync this folder");
    await click("Sync this folder");
    expect(setup()).toBeNull();
    expect([...calls("sync_enable"), ...calls("sync_preview"), ...calls("sync_disable")]).toEqual([]);

    await click("Sync this folder");
    preview.only_there = 4;
    await choose("Recipes");
    expect(calls("sync_preview")).toEqual([{ provider: "google_drive", remoteId: "r0" }]);
    expect(calls("sync_enable")).toEqual([{ provider: "google_drive", remoteId: "r0" }]);
  });

  it("says which folder there it is when that has another name", async () => {
    setUp({ account }, { remote_name: "Recipes" });
    await show();
    expect(panel().textContent).toContain("Syncs with “Recipes” in Google Drive");
    await act(async () => useStore.getState().setSyncFolder(synced));
    expect([...panel().querySelectorAll("p")].filter((p) => !p.closest("[inert]") && p.textContent!.startsWith("Syncs with"))).toEqual([]);
  });

  it("says what a merge does and waits for a yes when both sides have files", async () => {
    setUp({ account });
    remotes = [{ id: "r1", name: "Notes" }];
    preview = { same: 5, only_here: 1, only_there: 30, newer_here: 2, newer_there: 1, differing: ["a.md", "b.md", "c.md"] };
    await show();
    await click("Sync this folder");
    await choose("Notes");
    const lines = () => [...panel().querySelectorAll('[aria-label="Merge the folders"] li')].map((li) => li.textContent);
    expect(lines()).toEqual([
      "30 files only in Google Drive: copied to this computer.",
      "1 file only on this computer: copied to Google Drive.",
      "3 files different on each side: the later change is kept (2 from this computer, 1 from Google Drive). The other version can be recovered for 30 days.",
    ]);
    await click("Show the files that differ");
    expect(lines().slice(3)).toEqual(["a.md", "b.md", "c.md"]);
    await click("Back", panel());
    expect(calls("sync_enable")).toEqual([]);
    await choose("Notes");
    await click("Merge and sync");
    expect(calls("sync_enable")).toEqual([{ provider: "google_drive", remoteId: "r1" }]);
  });

  it("doesn't start when it can't tell what a merge would do", async () => {
    setUp({ account });
    remotes = [{ id: "r1", name: "Notes" }];
    await show();
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string) => {
      if (command === "sync_preview") throw "Couldn't reach the service (timeout)";
      return answer(command);
    });
    await click("Sync this folder");
    await choose("Notes");
    expect(setup()!.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the service (timeout)");
    expect(calls("sync_enable")).toEqual([]);
  });

  it("doesn't make a folder there when it can't tell which there are", async () => {
    setUp({ account });
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string) => {
      if (command === "sync_remote_folders") throw "Couldn't reach the service (timeout)";
      return answer(command);
    });
    await show();
    await click("Sync this folder");
    expect(panel().querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the service (timeout)");
    expect(sync().getAttribute("aria-checked")).toBe("false");
    expect(calls("sync_enable")).toEqual([]);
    remotes = [{ id: "r1", name: "Notes" }];
    invoke.mockImplementation(answer);
    await click("Sync this folder");
    expect(setup()).not.toBeNull();
  });

  it("syncs by hand only after a failure, and lists what was left out", async () => {
    setUp({ account }, { skipped: [{ path: "a:b.md", reason: "The name can't be used here." }] });
    await show();
    expect(panel().textContent).toContain("Last synced just now");
    expect(button("Try again")).toBeUndefined();
    await act(async () => useStore.getState().setSyncFolder({ ...overview.folder!, state: "error", message: "Google Drive is out of space." }));
    expect(panel().textContent).toContain("Google Drive is out of space.");
    await click("Try again");
    expect(calls("sync_now")).toHaveLength(1);
    await click("1 file left out");
    expect(panel().textContent).toContain("The name can't be used here.");
    expect(button("Set up again")).toBeUndefined();
  });

  it("is set up again in one go when it can't go on as it was", async () => {
    setUp({ account }, { state: "error", stuck: true, message: "The synced folder is no longer in your cloud storage" });
    await show();
    expect(button("Try again")).toBeUndefined();
    await click("Set up again", panel());
    expect(calls("sync_disable")).toHaveLength(1);
    expect(calls("sync_enable")).toEqual([{ provider: "google_drive", remoteId: null }]);
  });

  it("turns off with the switch, and knows later which folder there it was", async () => {
    setUp({ account }, { remote_id: "r7" });
    remotes = [{ id: "r7", name: "Other name" }];
    await show();
    expect(sync().getAttribute("aria-checked")).toBe("true");
    expect(panel().textContent).not.toContain("/home/me/Notes");
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string) => (command === "sync_disable" ? void (overview = { ...overview, folder: null }) : answer(command)));
    await click("Sync this folder");
    expect(calls("sync_disable")).toHaveLength(1);
    expect(sync().getAttribute("aria-checked")).toBe("false");
    // Also once Settings were closed.
    await act(async () => useStore.getState().setSettingsOpen(false));
    await act(async () => openSyncSettings());
    await click("Sync this folder");
    expect(choices()[0]).toBe("Other nameSynced with this folder before");
    await choose("Other name");
    expect(calls("sync_enable")).toEqual([{ provider: "google_drive", remoteId: "r7" }]);
  });

  it("only offers to resume, as pausing is in the sidebar", async () => {
    setUp({ account }, { state: "paused" });
    await show();
    expect(button("Pause syncing")).toBeUndefined();
    await click("Resume");
    expect(calls("sync_pause")).toEqual([{ paused: false }]);
  });

  it("asks about a large deletion, with neither answer picked beforehand", async () => {
    setUp({ account }, { state: "needs_review", deletions: { here: 14, there: 1, files_here: ["x.md"], files_there: ["y.md"] } });
    await show();
    expect(panel().textContent).toContain("This sync would delete 14 files on this computer and 1 in Google Drive.");
    expect(button("Pause syncing")).toBeUndefined();
    await click("Show the files (the first 2)");
    expect([...panel().querySelectorAll("li")].map((li) => li.textContent)).toEqual(["x.mdOn this computer", "y.mdIn Google Drive"]);
    expect(calls("sync_review")).toHaveLength(0);
    expect(document.activeElement).not.toBe(button("Delete them"));
    await click("Keep them");
    expect(calls("sync_review")).toEqual([{ apply: false }]);
    await click("Delete them");
    expect(calls("sync_review")).toEqual([{ apply: false }, { apply: true }]);
  });

  it("can be turned off, or connected again, after signing out", async () => {
    setUp({}, { state: "signed_out", message: "The sign-in has expired." });
    await show();
    expect(panel().textContent).toContain("The sign-in has expired.");
    await click("Connect again");
    expect(calls("sync_connect")).toEqual([{ provider: "google_drive" }]);
    await click("Sync this folder");
    expect(calls("sync_disable")).toHaveLength(1);
  });
});

describe("one service at a time", () => {
  const dropbox: SyncOverview["providers"][number] = { id: "dropbox", name: "Dropbox", configured: true, connecting: false, account: null };
  const other = { id: "2", name: "Ada", email: "ada@example.org" };
  const dialog = () => document.querySelector('[role="alertdialog"]');

  it("says what a switch does before the browser opens", async () => {
    setUp({ account });
    overview.providers.push({ ...dropbox });
    await show();
    expect(button("Connect")).toBeUndefined();
    await click("Switch to Dropbox", panel());
    expect(dialog()?.textContent).toContain("Google Drive is disconnected and your synced folders move to Dropbox");
    expect(dialog()?.textContent).toContain("No files are deleted.");
    await confirm("Cancel");
    expect(calls("sync_connect")).toHaveLength(0);
    await click("Switch to Dropbox", panel());
    await confirm("Switch to Dropbox");
    expect(calls("sync_connect")).toEqual([{ provider: "dropbox" }]);
    expect(calls("sync_disconnect")).toHaveLength(0);
  });

  it("asks too when the keys were only just added, and keeps them either way", async () => {
    setUp({ account });
    overview.providers.push({ ...dropbox, configured: false });
    await show();
    await click("Add keys for Dropbox");
    await type("App key", "abc");
    await submit();
    expect(calls("sync_set_keys")).toHaveLength(1);
    expect(dialog()?.textContent).toContain("Switch to Dropbox?");
    await confirm("Cancel");
    expect(calls("sync_connect")).toHaveLength(0);
  });

  it("shows a folder on its way to the new service as syncing with it", async () => {
    setUp({}, { state: "signed_out", message: "Connect Google Drive to go on syncing." });
    overview.providers.push({ ...dropbox, account: other });
    await show();
    expect(panel().textContent).toContain("Syncing");
    expect(panel().textContent).not.toContain("Connect Google Drive");
    expect(sync().getAttribute("aria-checked")).toBe("true");
  });

  it("asks before the folder is mixed with a different one there", async () => {
    setUp({}, { state: "signed_out" });
    overview.providers.push({ ...dropbox, account: other });
    remotes = [{ id: "id:1", name: "Notes" }];
    preview = { ...preview, only_here: 2, only_there: 3 };
    await show();
    await act(async () => useStore.getState().moveSync());
    expect(calls("sync_enable")).toHaveLength(0);
    // Syncing shows for a moment first.
    await act(async () => { await new Promise((done) => setTimeout(done, 650)); });
    expect(panel().querySelector('[aria-label="Merge the folders"]')?.textContent).toContain("3 files only in Dropbox");
    expect(sync().getAttribute("aria-checked")).toBe("true");
    await click("Merge and sync");
    expect(calls("sync_enable")).toEqual([{ provider: "dropbox", remoteId: "id:1" }]);
    expect(useStore.getState().syncMove).toBeNull();
  });
});

describe("folders from another computer", () => {
  const openPath = vi.fn(async () => {});
  /** Two there, neither of this folder's name. */
  async function list(path: string | null, folder: Partial<SyncFolder> | null = null) {
    setUp({ account }, folder);
    remotes = [{ id: "r1", name: "Recipes" }, { id: "r2", name: "Work" }];
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: { path: string }) =>
      command === "sync_download" ? "/home/me/Docs/Recipes" : command === "sync_fill" ? args.path : answer(command));
    await show(path);
    openPath.mockClear();
    useStore.setState({ openPath });
  }
  const where = () => panel().querySelector('[aria-label^="Where to put"]:not([inert])');
  const pick = (name: string) => act(async () => buttons(where()!).find((b) => b.textContent!.startsWith(name))!.click());

  it("downloads one into a new folder where asked, then opens it", async () => {
    await list(null);
    await click("Download Recipes");
    openDialog.mockResolvedValueOnce(null);
    await pick("A new folder");
    expect(calls("sync_download")).toHaveLength(0);

    openDialog.mockResolvedValueOnce("/home/me/Docs");
    await pick("A new folder");
    expect(openDialog).toHaveBeenLastCalledWith(expect.objectContaining({ directory: true }));
    expect(calls("sync_download")).toEqual([{ provider: "google_drive", remoteId: "r1", name: "Recipes", parent: "/home/me/Docs" }]);
    expect(openPath).toHaveBeenCalledWith("/home/me/Docs/Recipes");
    expect(useStore.getState().settingsOpen).toBe(false);
  });

  it("fills an empty folder that is already here without another question", async () => {
    await list(null);
    preview.only_there = 4;
    await click("Download Recipes");
    openDialog.mockResolvedValueOnce("/home/me/Empty");
    await pick("A folder you already have");
    expect(calls("sync_preview")).toEqual([{ provider: "google_drive", remoteId: "r1", path: "/home/me/Empty" }]);
    expect(calls("sync_fill")).toEqual([{ provider: "google_drive", remoteId: "r1", path: "/home/me/Empty" }]);
    expect(openPath).toHaveBeenCalledWith("/home/me/Empty");
  });

  it("says first what mixes when the folder here has files of its own", async () => {
    await list(null);
    // Also when there is nothing to download: they would go up.
    preview.only_here = 2;
    await click("Download Recipes");
    openDialog.mockResolvedValue("/home/me/Food");
    await pick("A folder you already have");
    expect(calls("sync_fill")).toHaveLength(0);
    expect(panel().textContent).toContain("2 files only on this computer: copied to Google Drive.");
    await click("Back");
    await pick("A folder you already have");
    await click("Merge and sync");
    expect(calls("sync_fill")).toHaveLength(1);
    expect(openPath).toHaveBeenCalledWith("/home/me/Food");
  });

  it("shows why it didn't work, beside the choice", async () => {
    await list(null);
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args: unknown) => {
      if (command === "sync_fill") throw "This folder already syncs.";
      return answer(command, args);
    });
    await click("Download Recipes");
    openDialog.mockResolvedValueOnce("/home/me/Other");
    await pick("A folder you already have");
    expect(where()!.querySelector('[role="alert"]')?.textContent).toBe("This folder already syncs.");
    // One at a time.
    await click("Download Work");
    expect(where()!.getAttribute("aria-label")).toBe("Where to put Work");
  });

  it("shows why it couldn't look the folders up, and tries again", async () => {
    setUp({ account });
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string) => {
      if (command === "sync_remote_folders") throw "Couldn't reach the service (timeout)";
      return answer(command);
    });
    await show(null);
    expect(panel().querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the service (timeout)");
    invoke.mockImplementation(answer);
    await click("Try again");
    expect(panel().querySelector('[role="alert"]:not([inert] *)')).toBeNull();
  });

  it("leaves out the one this folder syncs with", async () => {
    setUp({ account }, {});
    remotes = [{ id: "r0", name: "Notes" }, { id: "r1", name: "Recipes" }];
    await show();
    expect(button("Download Notes")).toBeUndefined();
    expect(button("Download Recipes")).toBeDefined();
  });
});
