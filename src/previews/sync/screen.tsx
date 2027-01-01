/** One screen of sync.html, with a made-up desktop side. Its address says what it starts with. */
import ReactDOM from "react-dom/client";
import "@/index.css";
import "./screen.css";
import { standInForDesktop } from "../desktop";

const query = new URLSearchParams(location.search);
const has = (key: string) => query.has(key);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const ACCOUNT = { id: "1", name: "A", email: "me@example.com" };
const synced = { provider: "dropbox", remote_id: "r0", remote_name: "Notes", state: "synced", stuck: false, last_synced: ago(12), progress: null, message: null, deletions: null, skipped: [] };
const syncing = { ...synced, state: "syncing", last_synced: null, progress: { done: 12, total: 55, bytes: 3e7, total_bytes: 1e8 } };
const FOLDERS: Record<string, object> = {
  synced,
  syncing,
  renamed: { ...synced, remote_id: "r1", remote_name: "Recipes" },
  error: { ...synced, state: "error", message: "Your Dropbox is full" },
};
const provider = (id: string, name: string, on: boolean) => ({ id, name, configured: true, connecting: false, own_key: "k", account: (on ? ACCOUNT : null) as typeof ACCOUNT | null });

// What the desktop side knows, and how it changes as things are pressed.
const state = {
  providers: [provider("google_drive", "Google Drive", false), provider("dropbox", "Dropbox", !has("none"))],
  folder: (FOLDERS[query.get("s") ?? ""] ?? null) as object | null,
};
const remotes = [
  ...(has("same") || (state.folder && query.get("s") !== "renamed") ? [{ id: "r0", name: "Notes" }] : []),
  ...(has("list") ? [{ id: "r1", name: "Recipes" }, { id: "r2", name: "Work" }] : []),
];
const MERGE = { same: 3, only_here: 2, only_there: 14, newer_here: 1, newer_there: 0, differing: ["Bread.md"] };
const FILL = { same: 0, only_here: 0, only_there: 16, newer_here: 0, newer_there: 0, differing: [] };

function syncFor(ms: number, folder = state.folder ?? synced) {
  state.folder = { ...folder, state: "syncing", last_synced: null, message: null, progress: syncing.progress };
  setTimeout(() => {
    state.folder = { ...folder, state: "synced", message: null, progress: null, last_synced: ago(0) };
    void useStore.getState().loadSync();
  }, ms);
}

standInForDesktop(async (command, args) => {
  switch (command) {
    case "sync_overview": return structuredClone(state);
    case "sync_remote_folders": return remotes;
    case "sync_preview": await wait(400); return has("mix") ? MERGE : FILL;
    case "plugin:dialog|open": return "/home/me/Food";
    case "sync_enable": {
      await wait(300);
      const id = args.remoteId ?? "r0";
      syncFor(4000, { ...synced, remote_id: id, remote_name: remotes.find((folder) => folder.id === id)?.name ?? "Notes" });
      return null;
    }
    case "sync_fill":
      await wait(300);
      if (has("refuse")) throw "This folder already syncs. Turn that off first, or choose another.";
      return args.path;
    case "sync_download": await wait(300); return "/home/me/Food/Recipes";
    case "sync_disable": state.folder = null; return null;
    case "sync_disconnect": state.providers.forEach((entry) => { if (entry.id === args.provider) entry.account = null; }); return null;
    case "sync_connect":
      await wait(800);
      state.providers.forEach((entry) => { entry.account = entry.id === args.provider ? ACCOUNT : null; });
      return null;
    case "sync_now":
      syncFor(2500);
      void useStore.getState().loadSync();
      return null;
    default: return null;
  }
});

// Only now: the app talks to the desktop side as it loads.
const { useStore } = await import("@/store");
const { SyncSettings } = await import("@/components/sync/SyncSettings");
const { ConfirmDialog } = await import("@/components/ConfirmDialog");
const { ThemeProvider } = await import("@/components/ThemeProvider");
const { TooltipProvider } = await import("@/components/ui/tooltip");

useStore.setState({
  target: has("home") ? null : { kind: "folder", path: "/home/me/Notes" },
  homeDir: "/home/me",
  mode: query.get("mode") ?? "light",
  sync: structuredClone(state),
  openPath: async (path: string) => {
    document.querySelector("#opened")!.textContent = `Not part of Glade: this page ends here. In the app, Settings closes and ${path.replace("/home/me", "~")} opens.`;
  },
} as never);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <ThemeProvider>
    <TooltipProvider>
      {/* Only the folder's part, when that is what the screen is about. */}
      <div id="box" className={has("all") ? "whole" : undefined}>
        <SyncSettings />
        <div id="opened" />
      </div>
      <ConfirmDialog />
    </TooltipProvider>
  </ThemeProvider>,
);

// The page it is on gives it its height and its mode.
let height = 0;
setInterval(() => {
  const box = document.getElementById("box");
  if (!box) return;
  // A question lies over the screen, and needs room.
  const next = Math.max(Math.ceil(box.getBoundingClientRect().height), document.querySelector("[role=alertdialog]") ? 260 : 0);
  if (next !== height) parent.postMessage({ height: height = next }, location.origin);
}, 50);
window.addEventListener("message", ({ origin, data }) => {
  if (origin === location.origin && data.mode) useStore.setState({ mode: data.mode });
});
parent.postMessage({ ready: true }, location.origin);

// Presses its way to the screen it stands for.
const find = (label: string) => [...document.querySelectorAll<HTMLElement>("button")]
  .find((entry) => !entry.closest("[inert]") && (entry.getAttribute("aria-label") ?? entry.textContent ?? "").startsWith(label));
for (const label of (query.get("do") ?? "").split("|").filter(Boolean)) {
  for (let i = 0; i < 40 && !find(label); i++) await wait(100);
  await wait(350);
  find(label)?.click();
}
