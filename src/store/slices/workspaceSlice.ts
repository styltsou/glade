import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir } from "@tauri-apps/api/path";
import { toast } from "sonner";
import type { HomeData, Target } from "@/types";
import * as T from "@/lib/tabs";
import { relativeTo } from "@/lib/paths";
import { mergeRecent } from "@/lib/recentFiles";
import { flushOpenEditors, openEditorsFor } from "@/lib/fileChanges";
import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import type { StoreState } from "../index";
import { forgetDateChanges } from "./calendarSlice";
import { resetNoteSession } from "./noteSlice";

export interface WorkspaceSlice {
  /** What this window shows; null means Home. */
  target: Target | null;
  /** Home drawn over the open target (Cmd/Ctrl+Shift+H). */
  homeOpen: boolean;
  home: HomeData | null;
  homeDir: string;
  workspaceReady: boolean;
  workspaceError: string | null;
  switcherOpen: boolean;
  /** A loose file to open as a tab once its containing folder has loaded. */
  pendingFile: string | null;
  /** Folder whose saved UI state (tree, last note...) has been restored. */
  uiLoadedFor: string | null;
  /** Last change made to a note by another program (consumed by the editor). */
  externalEvent: { path: string; kind: "modified" | "removed"; seq: number } | null;
  /** Keep every path in a burst, including changes for the other pane. */
  externalChanges: Record<string, { path: string; kind: "modified" | "removed"; seq: number }>;
  /** Invalidates derived views even when the note being shown did not change. */
  filesVersion: number;
  /**
   * Bumped when only other files (images, attachments) change. Local images and link styling
   * follow it, without rescanning the folder or reloading notes.
   */
  assetsVersion: number;
  assetsChanged: () => void;
  handleExternalChange: (e: { path: string; kind: "modified" | "removed" }) => void;
  /** The open folder was deleted or moved. */
  rootMissing: boolean;
  setRootMissing: (missing: boolean) => void;
  /** File watching is unavailable; poll the open note instead. */
  pollExternal: boolean;
  setPollExternal: (poll: boolean) => void;
  refreshTree: (force?: boolean) => Promise<void>;
  /** Restore tree expansion, per-note modes/scroll and the last open note. */
  restoreWorkspaceUi: (root: string) => Promise<void>;
  /** Save them (debounced by the caller). */
  saveWorkspaceUi: () => Promise<void>;

  initWorkspace: () => Promise<void>;
  applyTarget: (target: Target | null) => Promise<void>;
  loadHome: () => Promise<void>;
  /** One-time prompt to strip keys older Glade versions wrote into notes. */
  offerLegacyCleanup: () => Promise<void>;
  /** Open in this window, or focus the window already showing the path. */
  openPath: (path: string) => Promise<void>;
  closeTarget: () => Promise<void>;
  showHome: () => void;
  hideHome: () => void;
  pickFolder: () => Promise<void>;
  pickFile: () => Promise<void>;
  openSwitcher: () => void;
  closeSwitcher: () => void;
  pinFolder: (path: string) => Promise<void>;
  unpinFolder: (path: string) => Promise<void>;
  removeFromGlade: (path: string) => Promise<void>;
  locateFolder: (oldPath: string) => Promise<void>;
}

export const createWorkspaceSlice: StateCreator<StoreState, [], [], WorkspaceSlice> = (set, get) => ({
  target: null,
  homeOpen: false,
  home: null,
  homeDir: "",
  workspaceReady: false,
  workspaceError: null,
  switcherOpen: false,
  pendingFile: null,
  uiLoadedFor: null,
  externalEvent: null,
  externalChanges: {},
  filesVersion: 0,
  assetsVersion: 0,
  assetsChanged: () => set((s) => ({ assetsVersion: s.assetsVersion + 1 })),
  handleExternalChange: (e) => {
    const { target } = get();
    const path = target?.kind === "folder" ? relativeTo(target.path, e.path) ?? e.path : e.path;
    const editors = openEditorsFor(path);
    for (const editor of editors) editor.externalChange?.(e.kind);
    set((s) => {
      const event = { ...e, seq: s.filesVersion + 1 };
      const noteCache = { ...s.noteCache };
      if (!editors.length) delete noteCache[path];
      return {
        noteCache,
        filesVersion: event.seq,
        externalEvent: event,
        externalChanges: { ...s.externalChanges, [e.path]: event },
      };
    });
  },
  rootMissing: false,
  setRootMissing: (missing) => set({ rootMissing: missing }),
  pollExternal: false,
  setPollExternal: (poll) => set({ pollExternal: poll }),
  restoreWorkspaceUi: async (root) => {
    try {
      const ui = await invoke<{
        expanded_folders: string[];
        last_file: string | null;
        edit_mode: Record<string, boolean>;
        scroll: Record<string, number>;
        tabs: (string | null)[][];
        active_tab: number;
        focused_pane: number;
        tab_layout_version?: number;
        pinned_tabs?: number[];
        active_tabs?: number[];
        split_ratio?: number;
        closed_tabs?: string[];
        recent_files?: string[];
      }>("get_workspace_ui");
      // The window may have moved on to another folder while this loaded.
      if (get().target?.path !== root) return;
      set({
        expandedFolders: ui.expanded_folders,
        noteEditMode: ui.edit_mode,
        noteScrollPositions: ui.scroll,
        recentPaths: mergeRecent(get().recentPaths, ui.recent_files ?? []),
        uiLoadedFor: root,
      });
      const idToPath = get().idToPath;
      const restored = T.fromSaved(
        {
          groups: ui.tabs ?? [],
          activeIndex: ui.active_tabs ?? [],
          pinned: ui.pinned_tabs ?? [],
          focused: ui.focused_pane ?? 0,
          ratio: ui.split_ratio || 0.5,
        },
        (p) => !!idToPath[p],
        (folder) => !!findEntryByPath(get().entries, folder)?.is_dir,
      );
      // Bring back the closed-tab history, dropping anything that has gone since.
      get().setClosedTabs(
        T.pruneClosed(
          (ui.closed_tabs ?? []).map(T.decodeClosed).filter((e): e is T.ClosedTab => e !== null),
          (p) => !!idToPath[p],
          (folder) => !!findEntryByPath(get().entries, folder)?.is_dir,
        ),
      );
      if (restored && T.isPristine(get().tabsState)) {
        set({ tabsState: restored });
        await get().syncFocusedNote();
      } else if (ui.last_file && idToPath[ui.last_file] && !get().activeNote) {
        await get().openNote(ui.last_file);
      }
    } catch {
      set({ uiLoadedFor: root });
    }
  },

  saveWorkspaceUi: async () => {
    const { target, uiLoadedFor, expandedFolders, noteEditMode, noteScrollPositions, activeNote } = get();
    if (target?.kind !== "folder" || uiLoadedFor !== target.path) return;
    const relative = <T,>(m: Record<string, T>) =>
      Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(k)));
    const last = activeNote && !activeNote.path.startsWith("/") ? activeNote.path : null;
    const saved = T.toSaved(get().tabsState);
    const relativeTabs = saved.groups.map((tabs) => tabs.map((p) => (p && !p.startsWith("/") ? p : null)));
    await invoke("save_workspace_ui", {
      ui: {
        tabs: relativeTabs,
        closed_tabs: get()
          .closedTabs.map(T.encodeClosed)
          .filter((p): p is string => !!p && !p.startsWith("/")),
        recent_files: get().recentPaths,
        tab_layout_version: 3,
        active_tabs: saved.activeIndex,
        pinned_tabs: saved.pinned,
        split_ratio: saved.ratio,
        active_tab: saved.activeIndex[saved.focused] ?? 0,
        focused_pane: saved.focused,
        expanded_folders: expandedFolders,
        last_file: last,
        edit_mode: relative(noteEditMode),
        scroll: relative(noteScrollPositions),
      },
    }).catch(() => {});
  },

  refreshTree: async (force = false) => {
    const target = get().target;
    set((s) => ({
      filesVersion: s.filesVersion + 1,
      // Mounted editors own unsaved content; other cached copies can be fetched again on demand.
      noteCache: Object.fromEntries(Object.entries(s.noteCache).filter(([path]) => openEditorsFor(path).length > 0)),
    }));
    // A polling refresh first invalidates backend caches through list_vault.
    await get().loadVault(force);
    if (get().target !== target) return;
    await Promise.all([get().loadTags(), get().loadFolderNotes(), get().loadPinned(), get().loadHome()]);
    if (get().target !== target || target?.kind !== "folder" || get().vaultError || !get().isVaultLoaded) return;
    // A folder move can arrive without separate events for the Markdown files below it.
    // The tree leaves out hidden and ignored folders, so an open note it does not list is
    // checked on disk before it is called deleted.
    const unlisted: string[] = [];
    for (const path of Object.keys(get().noteCache)) {
      const rel = relativeTo(target.path, path) ?? path;
      if (path.startsWith("/") && rel === path) continue;
      if (!get().idToPath[rel]) unlisted.push(rel);
    }
    if (!unlisted.length) return;
    const version = get().filesVersion;
    const exist = await invoke<boolean[]>("paths_exist", { paths: unlisted }).catch(() => unlisted.map(() => true));
    if (get().target !== target || get().filesVersion !== version) return;
    unlisted.forEach((rel, i) => {
      if (!exist[i]) get().handleExternalChange({ path: `${target.path}/${rel}`, kind: "removed" });
    });
  },

  initWorkspace: async () => {
    try {
      await invoke("initialize_app");
      const [target, home] = await Promise.all([
        invoke<Target | null>("get_window_target"),
        homeDir().catch(() => ""),
      ]);
      set({ homeDir: home });
      await get().applyTarget(target);
    } catch (e) {
      set({ workspaceError: String(e) });
    } finally {
      set({ workspaceReady: true });
    }
  },

  applyTarget: async (target) => {
    const before = get();
    // A loose file whose folder is opening around it stays on screen: its tab,
    // note and mode carry over under the folder-relative path. Otherwise the
    // editor would flash the folder overview (and the folder's last note) first.
    const pending = target?.kind === "folder" ? before.pendingFile : null;
    const pendingRel = pending && target?.kind === "folder" ? relativeTo(target.path, pending) : null;
    const kept = pending && pendingRel ? {
      file: pending,
      rel: pendingRel,
      note: before.noteCache[pending] ?? (before.activeNote?.path === pending ? before.activeNote : null),
      mode: before.noteEditMode[pending],
      scroll: before.noteScrollPositions[pending],
    } : null;
    const keptNote = kept?.note ? { ...kept.note, id: kept.rel, path: kept.rel } : null;

    // Start from a clean slate so nothing from the previous root leaks in.
    resetNoteSession();
    forgetDateChanges();
    for (const run of Object.values(before.webPages)) run.stop.abort();
    set({
      webPages: {},
      target,
      homeOpen: false,
      workspaceError: null,
      vaultError: null,
      rootMissing: false,
      pollExternal: false,
      externalEvent: null,
      externalChanges: {},
      filesVersion: get().filesVersion + 1,
      uiLoadedFor: null,
      expandedFolders: [],
      noteEditMode: kept && kept.mode !== undefined ? { [kept.rel]: kept.mode } : {},
      noteScrollPositions: kept && kept.scroll !== undefined ? { [kept.rel]: kept.scroll } : {},
      entries: [],
      idToPath: {},
      noteCache: keptNote ? { [keptNote.path]: keptNote } : {},
      tags: [],
      isTagsLoaded: false,
      activeTagFilters: [],
      searchResults: [],
      sidebarQuery: "",
      activeNote: keptNote,
      tabsState: target?.kind === "folder" ? (kept ? T.renamePath(before.tabsState, kept.file, kept.rel) : T.rootTabs()) : T.initialTabs(),
      closedTabs: [],
      recentPaths: [],
      tabDropTarget: null,
      currentFolder: null,
      pinnedNotes: [],
      isPinnedLoaded: false,
      folderNotes: {},
      isVaultLoaded: false,
      sync: before.sync && { ...before.sync, folder: null },
      daily: null,
      dailySetup: null,
      calendarAt: null,
      focusBodyPath: null,
    });
    void get().loadSync();
    void get().loadDaily();

    if (!target) {
      await get().loadHome();
    } else if (target.kind === "folder") {
      get().loadHome();
      await get().loadVault();
      get().loadTags();
      get().loadAll();
      get().offerLegacyCleanup();
      await get().restoreWorkspaceUi(target.path);
      if (kept) {
        set({ pendingFile: null });
        // The folder's saved UI comes back first; the note the user was on keeps
        // its edit mode, and a scroll made meanwhile is not undone.
        set((s) => ({
          noteEditMode: kept.mode === undefined ? s.noteEditMode : { ...s.noteEditMode, [kept.rel]: kept.mode },
          noteScrollPositions: kept.scroll === undefined ? s.noteScrollPositions : { ...s.noteScrollPositions, [kept.rel]: s.noteScrollPositions[kept.rel] ?? kept.scroll },
        }));
        // The tab already shows it under its new path: this refreshes it from disk.
        await get().openNote(kept.rel, "active");
      } else if (get().pendingFile) {
        set({ pendingFile: null });
      }
    } else {
      await get().openNote(target.path);
    }
  },

  loadHome: async () => {
    const filesVersion = get().filesVersion;
    try {
      const home = await invoke<HomeData>("get_home_data");
      if (get().filesVersion !== filesVersion) return;
      set({ home });
    } catch (e) {
      set({ workspaceError: String(e) });
    }
  },

  offerLegacyCleanup: async () => {
    try {
      if (!(await invoke<boolean>("legacy_cleanup_pending"))) return;
      toast("Older versions of Glade added `id` and `pinned` lines to your notes' frontmatter.", {
        duration: Infinity,
        action: {
          label: "Remove them",
          onClick: async () => {
            const changed = await invoke<number>("cleanup_legacy");
            toast.success(`Cleaned ${changed} ${changed === 1 ? "note" : "notes"}`);
            get().loadVault();
          },
        },
        cancel: { label: "Keep", onClick: () => invoke("dismiss_legacy_cleanup") },
      });
    } catch {
      // Not critical.
    }
  },

  openPath: async (path) => {
    const { target } = get();
    try {
      // Re-selecting the folder this window already shows just leaves Home.
      if (target?.kind === "folder" && target.path === path) {
        set({ homeOpen: false });
        return;
      }
      await flushOpenEditors(get().saveNote);
      await get().saveWorkspaceUi();
      // Opening the folder around a loose file: keep that file open afterwards.
      if (target?.kind === "file" && target.path.startsWith(path.endsWith("/") ? path : `${path}/`)) {
        set({ pendingFile: target.path });
      }
      await invoke("open_path_cmd", { path });
      // The backend may have opened it in another window; leave the Home overlay.
      set({ homeOpen: false });
      await get().loadHome();
    } catch (e) {
      set({ pendingFile: null, workspaceError: String(e) });
      toast.error("Couldn't open path", { description: String(e) });
    }
  },

  closeTarget: async () => {
    // What was typed last has to be saved while the backend still knows the folder.
    // One that is gone has no editors open, and nowhere to save to.
    if (!get().rootMissing) {
      try {
        await flushOpenEditors(get().saveNote);
      } catch (e) {
        toast.error("Couldn't save what's open, so it stays open", { description: String(e) });
        return;
      }
      await get().saveWorkspaceUi().catch(() => {});
    }
    await invoke("close_target");
    await get().applyTarget(null);
  },

  showHome: () => {
    get().loadHome();
    set({ homeOpen: true });
  },
  hideHome: () => set({ homeOpen: false }),

  pickFolder: async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") await get().openPath(selected);
  },

  pickFile: async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Documents", extensions: ["md", "markdown", "mdx", "pdf"] }],
    });
    if (typeof selected === "string") await get().openPath(selected);
  },

  openSwitcher: () => {
    get().loadHome();
    set({ switcherOpen: true });
  },
  closeSwitcher: () => set({ switcherOpen: false }),

  pinFolder: async (path) => {
    await invoke("pin_folder", { path });
    await get().loadHome();
  },
  unpinFolder: async (path) => {
    await invoke("unpin_folder", { path });
    await get().loadHome();
  },
  removeFromGlade: async (path) => {
    await invoke("remove_from_glade", { path });
    await get().loadHome();
  },
  locateFolder: async (oldPath) => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected !== "string") return;
    await invoke("locate_folder", { oldPath, newPath: selected });
    await get().loadHome();
  },
});
