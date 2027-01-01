import { SyncSettings } from "@/components/sync/SyncSettings";
import { useStore } from "@/store";
import { giveDesktop } from "@/storybook/desktop";
import "./sync.css";

/** What a screen starts with, and what is pressed to get to it. */
export interface SyncScreenProps {
  /** How the open folder stands. Without it, it doesn't sync. */
  folder?: keyof typeof FOLDERS;
  /** No folder is open. */
  home?: boolean;
  /** No service is connected. */
  disconnected?: boolean;
  /** Dropbox has Recipes and Work. */
  others?: boolean;
  /** Dropbox has a folder with the name of the open one. */
  sameName?: boolean;
  /** The two folders have different files. */
  mixed?: boolean;
  /** The folder that is picked can't be used. */
  refused?: boolean;
  /** With the accounts, and not only the folder's part. */
  whole?: boolean;
  /** The buttons pressed, by how their names start. */
  press?: string[];
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const ACCOUNT = { id: "1", name: "A", email: "me@example.com" };
const PROGRESS = { done: 12, total: 55, bytes: 3e7, total_bytes: 1e8 };
const synced = { provider: "dropbox", remote_id: "r0", remote_name: "Notes", state: "synced", stuck: false, last_synced: ago(12), progress: null, message: null, deletions: null, skipped: [] };
export const FOLDERS = {
  synced,
  /** Before it knows how much there is to move. */
  starting: { ...synced, state: "syncing" },
  syncing: { ...synced, state: "syncing", last_synced: null, progress: PROGRESS },
  renamed: { ...synced, remote_id: "r1", remote_name: "Recipes" },
  error: { ...synced, state: "error", message: "Your cloud storage is full" },
  leftOut: { ...synced, skipped: [{ path: "a:b.md", reason: "This name isn't allowed there" }] },
  paused: { ...synced, state: "paused", last_synced: ago(180) },
  offline: { ...synced, state: "offline", last_synced: ago(95) },
  deletions: { ...synced, state: "needs_review", deletions: { here: 14, there: 1, files_here: ["Old/Bread.md"], files_there: ["Draft.md"] } },
  /** It synced with Google Drive until Dropbox was connected, where its name is taken. */
  switched: { ...synced, provider: "google_drive", state: "signed_out" },
  signedOut: { ...synced, state: "signed_out", message: "The sign-in has expired. Connect again." },
  stuck: { ...synced, state: "signed_out", stuck: true, message: "This folder syncs with ada@example.com, but Dropbox is connected as me@example.com. Connect ada@example.com to go on." },
};
const MERGE = { same: 3, only_here: 2, only_there: 14, newer_here: 1, newer_there: 0, differing: ["Bread.md"] };
const FILL = { same: 0, only_here: 0, only_there: 16, newer_here: 0, newer_there: 0, differing: [] };
const provider = (id: string, name: string, on: boolean) => ({ id, name, configured: true, connecting: false, own_key: "k", account: (on ? ACCOUNT : null) as typeof ACCOUNT | null });

/** A made-up desktop side that changes as things are pressed. Returns what ends it. */
export function startScreen({ folder, home, disconnected, others, sameName, mixed, refused }: SyncScreenProps): () => void {
  const state = {
    providers: [provider("google_drive", "Google Drive", false), provider("dropbox", "Dropbox", !disconnected)],
    folder: (folder ? FOLDERS[folder] : null) as object | null,
  };
  const remotes = [
    ...(sameName || (folder && folder !== "renamed") ? [{ id: "r0", name: "Notes" }] : []),
    ...(others ? [{ id: "r1", name: "Recipes" }, { id: "r2", name: "Work" }] : []),
  ];
  let timer = 0;
  const now = () => useStore.getState().sync?.folder;
  const syncFor = (ms: number, next: object = now() ?? synced) => {
    clearTimeout(timer);
    state.folder = { ...next, state: "syncing", last_synced: null, message: null, progress: PROGRESS };
    timer = window.setTimeout(() => {
      if (now()?.state !== "syncing") return;
      state.folder = { ...next, state: "synced", message: null, progress: null, last_synced: ago(0) };
      void useStore.getState().loadSync();
    }, ms);
  };
  const invoke = async (command: string, args: any) => {
    switch (command) {
      case "sync_overview": return structuredClone(state);
      case "sync_remote_folders": return remotes;
      case "sync_preview": await wait(400); return mixed ? MERGE : FILL;
      case "plugin:dialog|open": return "/home/me/Food";
      case "sync_enable": {
        await wait(300);
        const id = args.remoteId ?? "r0";
        syncFor(4000, { ...synced, remote_id: id, remote_name: remotes.find((entry) => entry.id === id)?.name ?? "Notes" });
        return null;
      }
      case "sync_fill":
        await wait(300);
        if (refused) throw "This folder already syncs. Turn that off first, or choose another.";
        return args.path;
      case "sync_download": await wait(300); return "/home/me/Food/Recipes";
      case "sync_disable": state.folder = null; return null;
      case "sync_disconnect": state.providers.forEach((entry) => { if (entry.id === args.provider) entry.account = null; }); return null;
      case "sync_connect":
        await wait(800);
        state.providers.forEach((entry) => { entry.account = entry.id === args.provider ? ACCOUNT : null; });
        if (now()?.state === "signed_out") syncFor(2500);
        return null;
      case "sync_now":
        syncFor(2500);
        void useStore.getState().loadSync();
        return null;
      case "sync_pause":
        if (args.paused) state.folder = { ...synced, ...now(), state: "paused", progress: null, last_synced: now()?.last_synced ?? ago(12) };
        else syncFor(2500);
        void useStore.getState().loadSync();
        return null;
    }
  };
  const takeAway = giveDesktop({ invoke }, {
    ...(home && { target: null }),
    sync: structuredClone(state) as never,
    syncMove: folder === "switched" ? { root: "/home/me/Notes", merge: { remoteId: "r0", preview: MERGE } } : null,
    openPath: async (path) => {
      document.querySelector("#sync-opened")!.textContent = `Not part of Glade: this story ends here. In the app, Settings closes and ${path.replace("/home/me", "~")} opens.`;
    },
  });
  return () => { clearTimeout(timer); takeAway(); };
}

/** Presses its way to the screen. */
export async function pressThrough(canvas: HTMLElement, press: string[] = []) {
  const find = (label: string) => [...canvas.querySelectorAll<HTMLElement>("button")]
    .find((entry) => !entry.closest("[inert]") && (entry.getAttribute("aria-label") ?? entry.textContent ?? "").startsWith(label));
  for (const label of press) {
    for (let i = 0; i < 40 && !find(label); i++) await wait(100);
    await wait(350);
    const button = find(label);
    if (!button) throw new Error(`There is no button “${label}” to press`);
    // A menu opens as it is pressed down.
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
    button.click();
  }
}

export function SyncScreen({ whole }: SyncScreenProps) {
  return (
    <div className="sync-screen">
      <div data-sync-box className={whole ? "whole" : undefined}>
        <SyncSettings />
        <div id="sync-opened" />
      </div>
    </div>
  );
}
