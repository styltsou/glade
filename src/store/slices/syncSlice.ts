import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { baseName } from "@/lib/paths";
import { mergesFolders, syncsElsewhere } from "@/lib/syncStatus";
import type { SyncFolder, SyncOverview, SyncPreview, SyncProviderId, SyncRemoteFolder } from "@/types";
import type { StoreState } from "../index";

/** Folder sync, as the backend last told it (docs/specs/folder-sync.md). Nothing here is saved. */
export interface SyncSlice {
  /** Null until it is read, and where the backend has no sync. */
  sync: SyncOverview | null;
  /** Why the last sign-in failed. Kept here: it can end long after the window that started it closed. */
  syncSignInError: { provider: SyncProviderId; message: string } | null;
  /** How `moveSync` ended where it didn't get through: with a question, as both sides have files and they differ, or an error. */
  /** The folder at the service each local one synced with until it was turned off, by path. */
  syncedBefore: Record<string, string>;
  syncMove: { root: string; merge?: { remoteId: string; preview: SyncPreview }; error?: string } | null;
  loadSync: () => Promise<void>;
  setSyncFolder: (folder: SyncFolder | null) => void;

  /** Ends once the browser is done. A failure is in `syncSignInError`. */
  connectSync: (provider: SyncProviderId) => Promise<void>;
  cancelSyncConnect: () => Promise<void>;
  syncNow: () => Promise<void>;
  /** Stop syncing the open folder until it is resumed, also across restarts. It goes on where it left off. */
  pauseSync: (paused: boolean) => Promise<void>;
  // The ones below reject with a message to show where they were asked for.
  disconnectSync: (provider: SyncProviderId) => Promise<void>;
  /** Use the user's own keys for a service. `secret` is empty where it has none. */
  setSyncKeys: (provider: SyncProviderId, clientId: string, secret: string) => Promise<void>;
  removeSyncKeys: (provider: SyncProviderId) => Promise<void>;
  listSyncFolders: (provider: SyncProviderId) => Promise<SyncRemoteFolder[]>;
  /** What `enableSync` with this folder would do first, or `fillSync` of the one at `path`. */
  previewSync: (provider: SyncProviderId, remoteId: string, path?: string) => Promise<SyncPreview>;
  /** Sync the open folder with one kept there, or with a new one of the same name. */
  enableSync: (provider: SyncProviderId, remoteId: string | null) => Promise<void>;
  /**
   * Sync the open folder with the connected service instead of the one it was set up with: with the folder of
   * its name there, or a new one. Does nothing where it needn't move. `useSyncMove` calls it.
   */
  moveSync: () => Promise<void>;
  /** Turn syncing off for the open folder. Files stay on both sides; turned on again, it is set up afresh. */
  disableSync: () => Promise<void>;
  /** Answer `needs_review`: delete the files, or keep them and bring back the other side's. */
  reviewSync: (apply: boolean) => Promise<void>;
  /** Make a local folder for one kept there. Returns its path; opening it fills it. */
  downloadSync: (provider: SyncProviderId, remote: SyncRemoteFolder, parent: string) => Promise<string>;
  /** Sync a local folder that is already there with one kept there. Returns its path. */
  fillSync: (provider: SyncProviderId, remoteId: string, path: string) => Promise<string>;
}

/** What the backend answers to a sign-in the user gave up on: not a failure. */
const CANCELLED = "Sign-in was cancelled";

export const createSyncSlice: StateCreator<StoreState, [], [], SyncSlice> = (set, get) => {
  let loads = 0;
  let events = 0;
  const moving = new Set<string>();

  const run = async (command: string, args?: Record<string, unknown>) => {
    try {
      await invoke(command, args);
    } finally {
      await get().loadSync();
    }
  };

  return {
    sync: null,
    syncSignInError: null,
    syncMove: null,
    syncedBefore: {},

    loadSync: async () => {
      const load = ++loads;
      const before = events;
      const { target } = get();
      const sync = await invoke<SyncOverview | null>("sync_overview").catch(() => null);
      // The window may show another folder by now, or have asked again.
      if (load !== loads || get().target !== target || !sync?.providers) return;
      // An event that came meanwhile is newer than this reply.
      set((s) => ({ sync: events === before ? sync : { ...sync, folder: s.sync?.folder ?? null } }));
    },
    setSyncFolder: (folder) => {
      events += 1;
      set((s) => ({ sync: { providers: s.sync?.providers ?? [], folder } }));
    },

    connectSync: async (provider) => {
      // Said at once: the backend's own word for it takes a moment.
      set((s) => ({
        syncSignInError: null,
        sync: s.sync && { ...s.sync, providers: s.sync.providers.map((p) => (p.id === provider ? { ...p, connecting: true } : p)) },
      }));
      try {
        await run("sync_connect", { provider });
      } catch (cause) {
        const message = String(cause);
        if (!message.includes(CANCELLED)) set({ syncSignInError: { provider, message } });
      }
    },
    cancelSyncConnect: () => invoke<void>("sync_cancel_connect").catch(() => {}),
    syncNow: async () => {
      const { sync, moveSync } = get();
      if (sync?.folder && syncsElsewhere(sync.folder, sync.providers)) return moveSync();
      try {
        await invoke("sync_now");
      } catch (cause) {
        toast.error("Couldn't sync", { description: String(cause) });
      }
    },
    pauseSync: async (paused) => {
      try {
        await invoke("sync_pause", { paused });
      } catch (cause) {
        toast.error(paused ? "Couldn't pause syncing" : "Couldn't resume syncing", { description: String(cause) });
      }
    },

    disconnectSync: (provider) => run("sync_disconnect", { provider }),
    setSyncKeys: (provider, clientId, secret) => run("sync_set_keys", { provider, clientId, secret }),
    removeSyncKeys: (provider) => run("sync_remove_keys", { provider }),
    listSyncFolders: async (provider) => (await invoke<SyncRemoteFolder[] | null>("sync_remote_folders", { provider })) ?? [],
    previewSync: (provider, remoteId, path) => invoke<SyncPreview>("sync_preview", { provider, remoteId, path }),
    enableSync: async (provider, remoteId) => {
      await run("sync_enable", { provider, remoteId });
      set({ syncMove: null });
    },
    moveSync: async () => {
      const { target } = get();
      if (target?.kind !== "folder" || moving.has(target.path)) return;
      const root = target.path;
      // The commands act on the folder that is open.
      // Not any more once its sync is turned off or paused.
      const wanted = () => get().target === target && !!get().sync?.folder && get().sync!.folder!.state !== "paused";
      moving.add(root);
      set({ syncMove: null });
      try {
        // Asked for afresh: right after a sign-in the one here can still be the old one.
        const { folder, providers } = await invoke<SyncOverview>("sync_overview");
        const next = folder && syncsElsewhere(folder, providers);
        if (!next || !wanted()) return;
        const there = (await get().listSyncFolders(next.id)).find(({ name }) => name === (folder.remote_name || baseName(root)));
        const preview = there && await get().previewSync(next.id, there.id);
        if (!wanted()) return;
        if (there && preview && mergesFolders(preview)) set({ syncMove: { root, merge: { remoteId: there.id, preview } } });
        else await get().enableSync(next.id, there?.id ?? null);
      } catch (cause) {
        set({ syncMove: { root, error: String(cause) } });
      } finally {
        moving.delete(root);
      }
    },
    disableSync: async () => {
      const { target, sync } = get();
      await run("sync_disable");
      const remote = sync?.folder?.remote_id;
      set((s) => ({
        syncMove: null,
        ...(target?.kind === "folder" && remote && { syncedBefore: { ...s.syncedBefore, [target.path]: remote } }),
      }));
    },
    reviewSync: (apply) => run("sync_review", { apply }),
    downloadSync: (provider, remote, parent) =>
      invoke<string>("sync_download", { provider, remoteId: remote.id, name: remote.name, parent }),
    fillSync: (provider, remoteId, path) => invoke<string>("sync_fill", { provider, remoteId, path }),
  };
};
