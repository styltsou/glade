import { useEffect } from "react";
import { useAssistant } from "@/store/assistant";
import { AI_ENABLED } from "@/lib/features";
import { Sidebar } from "@/components/Sidebar";
import { useSyncMove } from "@/hooks/useSyncMove";
import { useSidebarPreview } from "@/hooks/useSidebarPreview";
import { useSidebarRoom } from "@/hooks/useSidebarRoom";
import { TitleBar } from "@/components/TitleBar";
import { WindowResizeHandles } from "@/components/WindowResizeHandles";
import { focusedGroup } from "@/lib/tabs";
import { CommandPalette } from "@/components/CommandPalette";
import { useImageDrop } from "@/hooks/useImageDrop";
import { Lightbox } from "@/components/Lightbox";
import { DragGhost } from "@/components/dnd/DragGhost";
import { CreateFolderDialog } from "@/components/CreateFolderDialog";
import { RenameDialog } from "@/components/RenameDialog";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { WelcomeHome } from "@/components/WelcomeHome";
import { Onboarding } from "@/components/Onboarding";
import { PaneArea } from "@/components/PaneArea";
import { FRAME_GAP, pageCorner, useSidebarVisible } from "@/lib/surfaces";
import { FolderSwitcher } from "@/components/FolderSwitcher";
import { MissingLinkDialog } from "@/components/MissingLinkDialog";
import { ShortcutsDialog } from "@/components/ShortcutsDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DailyNotesSetup } from "@/components/DailyNotesSetup";
import { NoteOnDialog } from "@/components/calendar/NoteOnDialog";
import { RootMissing } from "@/components/RootMissing";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { relativeTo } from "@/lib/paths";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { followSharedSettings } from "@/lib/sharedSettings";
import { useStore } from "@/store";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { showWindowOnce } from "@/lib/showWindow";
import { listenHere } from "@/lib/windowEvents";
import type { SyncFolder, Target } from "@/types";

import { AssistantDock } from "@/components/assistant/AssistantDock";

function SharedDialogs() {
  const renameOpen = useStore((state) => state.renameOpen);
  const renamePath = useStore((state) => state.renamePath);
  const renameIsFolder = useStore((state) => state.renameIsFolder);
  const closeRename = useStore((state) => state.closeRename);

  const deleteOpen = useStore((state) => state.deleteOpen);
  const deletePath = useStore((state) => state.deletePath);
  const deleteName = useStore((state) => state.deleteName);
  const deleteIsFolder = useStore((state) => state.deleteIsFolder);
  const closeDelete = useStore((state) => state.closeDelete);

  const createFolderOpen = useStore((state) => state.createFolderOpen);
  const createFolderParentPath = useStore((state) => state.createFolderParentPath);
  const closeCreateFolder = useStore((state) => state.closeCreateFolder);


  const createFolder = useStore((state) => state.createFolder);
  const renameFile = useStore((state) => state.renameFile);
  const renameFolder = useStore((state) => state.renameFolder);
  const deleteEntry = useStore((state) => state.deleteEntry);

  return (
    <>
      <RenameDialog
        isOpen={renameOpen}
        onOpenChange={(open) => { if (!open) closeRename(); }}
        path={renamePath}
        isFolder={renameIsFolder}
        onRename={async (name) => {
          if (!renamePath) return null;
          return renameIsFolder ? renameFolder(renamePath, name) : renameFile(renamePath, name);
        }}
      />
      <DeleteConfirmDialog
        open={deleteOpen}
        onOpenChange={(open) => { if (!open) closeDelete(); }}
        name={deleteName}
        type={deleteIsFolder ? "folder" : "note"}
        onConfirm={() => {
          if (deletePath) deleteEntry(deletePath);
          closeDelete();
        }}
      />
      <CreateFolderDialog
        isOpen={createFolderOpen}
        onOpenChange={(open) => { if (!open) closeCreateFolder(); }}
        onCreate={(folderName) => {
          const newPath = createFolderParentPath 
            ? `${createFolderParentPath}/${folderName}`
            : folderName;
          createFolder(newPath);
        }}
      />
      <ErrorBoundary>
        <FolderSwitcher />
      </ErrorBoundary>
      <MissingLinkDialog />
      <ShortcutsDialog />
      <SettingsDialog />
      <DailyNotesSetup />
      <NoteOnDialog />
      <ConfirmDialog />
    </>
  );
}

function App() {
  const assistantOpen = useAssistant((s) => s.open);
  const chatLeft = useAssistant((s) => AI_ENABLED && s.layout === "chat-left");
  const initWorkspace = useStore((state) => state.initWorkspace);
  const applyTarget = useStore((state) => state.applyTarget);
  const workspaceReady = useStore((state) => state.workspaceReady);
  const target = useStore((state) => state.target);
  const homeOpen = useStore((state) => state.homeOpen);
  const onboarded = useStore((state) => state.onboarded);
  const rootMissing = useStore((state) => state.rootMissing);
  const restoring = useStore((state) => state.target?.kind === "folder" && state.uiLoadedFor !== state.target.path);
  const selectNote = useStore((state) => state.selectNote);
  const openPath = useStore((state) => state.openPath);
  const isReady = workspaceReady;
  const showWelcome = !target || homeOpen;
  const sidebarVisible = useSidebarVisible();
  const sidebarCollapsed = useStore((state) => state.sidebarCollapsed);
  useSidebarRoom();
  useSyncMove();
  const sidebarPreview = useSidebarPreview(sidebarCollapsed && !showWelcome && target?.kind === "folder");
  const firstGroup = useStore((state) => state.tabsState.groups[0]);

  useEffect(() => {
    initWorkspace();
    // Warm the editor chunk so the first note doesn't flash a skeleton.
    void import("@/components/Editor");
  }, [initWorkspace]);

  // Windows start hidden (no white flash); show once the first screen is ready.
  useEffect(() => {
    if (!isReady) return;
    const frame = requestAnimationFrame(() => void showWindowOnce());
    return () => cancelAnimationFrame(frame);
  }, [isReady]);
  // A large folder can take a while to scan: don't keep the window hidden for
  // it. The tree and tabs have their own loading states.
  useEffect(() => {
    const timer = setTimeout(() => void showWindowOnce(), 150);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => followSharedSettings(), []);

  // The backend routes opens (CLI, file manager, Home) to this window.
  useEffect(() => {
    let treeTimer: ReturnType<typeof setTimeout> | null = null;
    const changes: { path: string; kind: "modified" | "removed" }[] = [];
    let changesTimer: ReturnType<typeof setTimeout> | null = null;
    const unlisten = [
      listenHere<Target>("workspace-changed", (e) => applyTarget(e.payload)),
      // A note or folder renamed by another program (a terminal, the file manager, git).
      listenHere<{ from: string; to: string }>("external-move", (e) => {
        void useStore.getState().followExternalMove(e.payload.from, e.payload.to);
      }),
      // A burst (a git checkout, a sync) arrives as one event per file. Applying them together
      // means one render and one round of reloads instead of one per file.
      listenHere<{ path: string; kind: "modified" | "removed" }>("external-change", (e) => {
        changes.push(e.payload);
        changesTimer ??= setTimeout(() => {
          changesTimer = null;
          const batch = changes.splice(0);
          for (const change of batch) useStore.getState().handleExternalChange(change);
        }, 30);
      }),
      listenHere("tree-changed", () => {
        if (treeTimer) clearTimeout(treeTimer);
        treeTimer = setTimeout(() => useStore.getState().refreshTree(), 200);
      }),
      // Only images or other non-note files changed: no rescan.
      listenHere("assets-changed", () => useStore.getState().assetsChanged()),
      listenHere("root-removed", () => useStore.getState().setRootMissing(true)),
      listenHere("watch-unavailable", () => {
        if (useStore.getState().pollExternal) return;
        useStore.getState().setPollExternal(true);
        toast("Can't watch this folder for changes. Glade checks for them when you come back to it.");
      }),
      listenHere<string>("show-file", (e) => {
        const root = useStore.getState().target;
        const rel = root?.kind === "folder" ? relativeTo(root.path, e.payload) : null;
        useStore.getState().hideHome();
        selectNote(rel ?? e.payload);
      }),
      listenHere<SyncFolder | null>("sync-folder", (e) => useStore.getState().setSyncFolder(e.payload)),
      // Every window shows the same accounts.
      listen("sync-accounts", () => void useStore.getState().loadSync()),
    ];
    return () => {
      if (treeTimer) clearTimeout(treeTimer);
      if (changesTimer) clearTimeout(changesTimer);
      unlisten.forEach((p) => p.then((fn) => fn()));
    };
  }, [applyTarget, selectNote]);

  // Remember this folder's tree, last note and per-note modes (outside its files).
  const rootKind = useStore((state) => state.target?.kind);
  const rootPathForUi = useStore((state) => state.target?.path);
  useEffect(() => {
    if (rootKind !== "folder") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useStore.subscribe((s, prev) => {
      if (
        s.expandedFolders === prev.expandedFolders &&
        s.noteEditMode === prev.noteEditMode &&
        s.noteScrollPositions === prev.noteScrollPositions &&
        s.tabsState === prev.tabsState &&
        s.closedTabs === prev.closedTabs &&
        s.recentPaths === prev.recentPaths &&
        s.activeNote?.path === prev.activeNote?.path
      ) {
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => useStore.getState().saveWorkspaceUi(), 600);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [rootKind, rootPathForUi]);

  // Fallback when the OS watcher can't be used. No polling: Glade checks once each time its window
  // is focused or shown again, which is when changes made elsewhere can matter.
  const pollExternal = useStore((state) => state.pollExternal);
  useEffect(() => {
    if (!pollExternal) return;
    let checking = false;
    const check = async () => {
      if (checking || document.visibilityState === "hidden") return;
      checking = true;
      try { await checkForChanges(); } finally { checking = false; }
    };
    const checkForChanges = async () => {
      const { activeNote: note, target: t } = useStore.getState();
      if (t?.kind === "folder") void useStore.getState().refreshTree(true);
      if (!note) return;
      try {
        const state = await invoke<string>("check_external", { path: note.path });
        if (state === "unchanged") return;
        const abs = note.path.startsWith("/") ? note.path : `${t?.path ?? ""}/${note.path}`;
        useStore.getState().handleExternalChange({ path: abs, kind: state === "removed" ? "removed" : "modified" });
      } catch {
        // ignore
      }
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [pollExternal]);

  useImageDrop(!showWelcome);

  // Dropping a folder or markdown file opens it.
  useEffect(() => {
    if (!showWelcome) return;
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "drop" && event.payload.paths.length > 0) {
        openPath(event.payload.paths[0]);
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [showWelcome, openPath]);

  // The mouse's back and forward side buttons.
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      // Never let the webview itself go back a page.
      e.preventDefault();
      const st = useStore.getState();
      if (e.type !== "mouseup" || !st.target || st.homeOpen) return;
      if (e.button === 3) st.goBack();
      else st.goForward();
    };
    window.addEventListener("mousedown", onMouse);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("mousedown", onMouse);
      window.removeEventListener("mouseup", onMouse);
    };
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      // Tabs and splits (only when a folder or file is open).
      const st = useStore.getState();
      if (st.target && !st.homeOpen && !e.altKey) {
        if (e.key === "Tab") {
          e.preventDefault();
          const { tabs, activeId } = focusedGroup(st.tabsState);
          const i = tabs.findIndex((t) => t.id === activeId);
          const next = tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
          if (!next) return;
          st.activateTab(st.tabsState.focused, next.id);
          return;
        }
        if (/^[1-9]$/.test(e.key) && !e.shiftKey) {
          const tab = focusedGroup(st.tabsState).tabs[Number(e.key) - 1];
          if (tab) {
            e.preventDefault();
            st.activateTab(st.tabsState.focused, tab.id);
            return;
          }
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  if (!isReady) {
    return (
      // Plain background while the folder loads: no text to flash by.
      <main className="app-frame flex flex-col h-screen w-full bg-background text-foreground">
        <WindowResizeHandles />
      </main>
    );
  }

  return (
    <TooltipProvider disableHoverableContent>
      <main data-chat-layout={chatLeft ? "left" : "right"} className="app-frame flex flex-col h-screen w-full bg-background text-foreground overflow-hidden">
        <TitleBar sidebarPreview={sidebarPreview} />
        {/* The frame. Pulled up 1px so the pages' top edge runs under the tabs. */}
        <div className={`-mt-px flex min-h-0 w-full flex-1 overflow-hidden bg-sidebar ${chatLeft ? "flex-row-reverse" : ""}`}>
          {!showWelcome && target?.kind === "folder" && <Sidebar sidebarPreview={sidebarPreview} />}
          <div
            key={showWelcome ? "home" : "doc"}
            style={{ marginLeft: chatLeft ? (assistantOpen && !showWelcome && !rootMissing ? 0 : FRAME_GAP) : (sidebarVisible ? 0 : FRAME_GAP), marginRight: chatLeft ? (sidebarVisible ? 0 : FRAME_GAP) : (assistantOpen && !showWelcome && !rootMissing ? 0 : FRAME_GAP), marginBottom: FRAME_GAP }}
            className="document-area sidebar-motion relative z-0 flex min-w-0 flex-1 flex-col overflow-hidden"
          >
              {showWelcome || rootMissing || restoring ? (
                <div
                  {...pageCorner(!chatLeft && sidebarVisible, showWelcome ? undefined : firstGroup)}
                  className="surface-page flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  {/* While saved tabs load the page stays blank rather than flashing the overview. */}
                  {showWelcome ? (onboarded ? <WelcomeHome /> : <Onboarding />) : rootMissing ? <RootMissing /> : null}
                </div>
              ) : (
                <PaneArea />
              )}
          </div>
          {AI_ENABLED && target && !showWelcome && !rootMissing && !restoring && <AssistantDock key={`${target.kind}:${target.path}`} scope={`${target.kind}:${target.path}`} />}
        </div>
        <CommandPalette />
        <DragGhost />
        <Lightbox />
        <SharedDialogs />
        <Toaster />
        <WindowResizeHandles />
      </main>
    </TooltipProvider>
  );
}

export default App;
