import { focusedItem, shownIn } from "@/lib/tabs";
import { isPdfPath } from "@/lib/paths";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@/store";
import type { VaultEntry } from "@/types";
import {
  Folder,
  FolderOpen,
  Pencil as PencilIcon,
  Copy as CopyIcon,
  FilePen as FilePenIcon,
  Pin as DrawingPinFilledIcon,
  PinOff as PinOffIcon,
  Trash2 as TrashIcon,
  Plus as PlusIcon,
  PanelTop as NewTabIcon,
  Columns2 as ColumnsIcon,
  FolderSearch as FolderSearchIcon,
  ClipboardCopy as ClipboardCopyIcon,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { FileIcon } from "@/components/FileIcon";
import { KindIcon } from "@/components/KindIcon";
import { findEntryByPath, sortEntries } from "./file-tree-helpers";
import { cn, SIDEBAR_COLLAPSE } from "@/lib/utils";
import { bindingFor, formatClick, formatShortcut } from "@/lib/keybindings";
import { copyPath, revealInFileManager } from "@/lib/fileActions";
import { createNoteFromPdf } from "@/lib/pdfNote";
import { Tip } from "@/components/ui/tooltip";
import { NoteTipLabel } from "./NoteTipLabel";
import { MarqueeText } from "@/components/ui/marquee-text";
import { useNoteLabel } from "@/lib/noteLabel";

export function FileTreeNodeStatic({ entry }: { entry: VaultEntry }) {
  const label = useNoteLabel();
  if (entry.is_dir) {
    return (
      <div className="flex items-center gap-1 w-full rounded-md px-2 py-1.5 text-sm font-medium bg-sidebar-accent text-foreground shadow-lg">
        <KindIcon kind="folder" className="size-3.5 shrink-0" richClassName="size-4" />
        <span className="truncate">{entry.name}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center w-full rounded-md py-1.5 px-2 text-sm text-left bg-sidebar-accent text-foreground shadow-lg">
      <span className="truncate">{label(entry.path, entry.name)}</span>
    </div>
  );
}

const PLAIN_ROW =
  "text-sidebar-foreground hover:text-foreground hover:bg-foreground/[0.06] active:bg-foreground/[0.09] group-data-[state=open]/menu:bg-foreground/[0.09] group-data-[state=open]/menu:text-foreground";
/** The row of what a pane shows. The other pane's is much quieter: only one row says where you are. */
const SHOWN_ROW = {
  focused: "bg-foreground/[0.09] text-foreground shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.04)]",
  other: `bg-foreground/[0.035] ${PLAIN_ROW}`,
};

function useFileTreeStore() {
  const openNote = useStore((state) => state.openNote);
  const duplicateNote = useStore((state) => state.duplicateNote);
  const createNote = useStore((state) => state.createNote);
  const openCreateFolder = useStore((state) => state.openCreateFolder);
  const pinNote = useStore((state) => state.pinNote);
  const unpinNote = useStore((state) => state.unpinNote);
  const prefetchNote = useStore((state) => state.prefetchNote);
  const openRename = useStore((state) => state.openRename);
  const openDelete = useStore((state) => state.openDelete);
  const navigateToFolder = useStore((state) => state.navigateToFolder);
  const openFolderInNewTab = useStore((state) => state.openFolderInNewTab);
  const openFolderToSide = useStore((state) => state.openFolderToSide);
  const expandedFolders = useStore((state) => state.expandedFolders);
  const pinnedNotePaths = useStore((state) => state.pinnedNotePaths);
  const toggleFolderExpanded = useStore((state) => state.toggleFolderExpanded);

  return {
    openNote,
    duplicateNote,
    createNote,
    openCreateFolder,
    pinNote,
    unpinNote,
    prefetchNote,
    openRename,
    openDelete,
    navigateToFolder,
    openFolderInNewTab,
    openFolderToSide,
    expandedFolders,
    pinnedNotePaths,
    toggleFolderExpanded,
  };
}

interface FileTreeNodeProps {
  entry: VaultEntry;
  isDraggingId?: string | null;
  dropTarget?: string | null;
  onMouseDown?: (e: React.MouseEvent, entry: VaultEntry) => void;
  onToggleFolder?: (path: string) => void;
}

export function FileTreeNode({ entry, isDraggingId, dropTarget, onMouseDown, onToggleFolder }: FileTreeNodeProps) {
  const {
    openNote,
    duplicateNote,
    createNote,
    openCreateFolder,
    pinNote,
    unpinNote,
    prefetchNote,
    openRename,
    openDelete,
    navigateToFolder,
    openFolderInNewTab,
    openFolderToSide,
    expandedFolders,
    pinnedNotePaths,
    toggleFolderExpanded,
  } = useFileTreeStore();
  const label = useNoteLabel();

  const expanded = expandedFolders.includes(entry.path);
  const isDraggingThis = isDraggingId === entry.path;
  const isOverFolder = dropTarget === entry.path;
  const isPinned = pinnedNotePaths.includes(entry.path);
  const shown = useStore((state) => shownIn(state.tabsState, entry.path));
  // A folded folder stands in for what the focused pane shows, when that is inside it.
  const holdsFocused = useStore((state) => {
    if (!entry.is_dir || expanded) return false;
    const item = focusedItem(state.tabsState);
    return !!item?.startsWith(`${entry.path}/`) && !!findEntryByPath(entry.children, item);
  });

  // A note made from this menu takes the keyboard (its title field).
  const madeNote = useRef(false);

  // Children stay mounted while they animate closed, and mount one frame
  // before they animate open, so the transition has a start and an end.
  const [childrenMounted, setChildrenMounted] = useState(expanded);
  const [childrenOpen, setChildrenOpen] = useState(expanded);
  const unmountTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(unmountTimer.current);
    if (expanded) {
      setChildrenMounted(true);
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setChildrenOpen(true)));
      return () => cancelAnimationFrame(frame);
    }
    setChildrenOpen(false);
    // Fallback in case transitionend never fires (reduced motion, no support).
    unmountTimer.current = setTimeout(() => setChildrenMounted(false), 200);
    return () => clearTimeout(unmountTimer.current);
  }, [expanded]);

  const handleClick = (e?: React.MouseEvent) => {
    if (entry.is_dir) {
      // As for a note: Ctrl/Cmd-click for a new tab, Alt-click beside what is open.
      if (e && (e.ctrlKey || e.metaKey)) return openFolderInNewTab(entry.path);
      if (e?.altKey) return openFolderToSide(entry.path);
      // The later clicks of a double-click open the folder (onDoubleClick), so only
      // the first one folds or unfolds it. From the keyboard, detail is 0.
      if (e && e.detail > 1) return;
      toggleFolderExpanded(entry.path);
    } else {
      // Ctrl/Cmd-click: new tab. Alt-click: beside the current note.
      const mode = e && (e.ctrlKey || e.metaKey) ? "tab" : e?.altKey ? "side" : "active";
      openNote(entry.path, mode, {
        path: entry.path,
        title: entry.name,
        tags: entry.tags,
        updated: entry.modified,
      });
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (onMouseDown) {
      onMouseDown(e, entry);
    }
  };

  if (entry.is_dir) {
    const children = sortEntries(entry.children);

    return (
      <div
        data-folder-id={entry.path}
        className="relative transition-colors duration-100 rounded-md folder-drop-zone"
        style={{
          background: isOverFolder ? "hsl(var(--primary) / 0.1)" : "transparent",
          outline: isOverFolder ? "1px solid hsl(var(--primary))" : "1px solid transparent",
          outlineOffset: -1,
          zIndex: isOverFolder ? 10 : "auto",
        }}
      >
        <ContextMenu>
          <ContextMenuTrigger className="group/menu">
            <div className="relative group/folder">
              <Tip label={entry.name} side="right">
                <button
                  onClick={handleClick}
                  // With a modifier the first click has already opened it elsewhere.
                  onDoubleClick={(e) => !e.ctrlKey && !e.metaKey && !e.altKey && navigateToFolder(entry.path)}
                  onAuxClick={(e) => e.button === 1 && (e.preventDefault(), openFolderInNewTab(entry.path))}
                  onMouseDown={handleMouseDown}
                  data-shown={shown ?? undefined}
                  data-holds-focused={holdsFocused || undefined}
                  className={cn(
                    "flex items-center gap-1.5 w-full rounded-lg px-2.5 py-[7px] text-sm font-medium tracking-[-0.005em] transition-colors cursor-pointer",
                    shown ? SHOWN_ROW[shown] : PLAIN_ROW,
                  )}
                >
                  <KindIcon kind="folder" open={expanded} className="size-4 shrink-0" />
                  <MarqueeText disabled={!!isDraggingId}>{entry.name}</MarqueeText>
                  {holdsFocused && (
                    <span role="img" aria-label="Holds what is open" className="size-1.5 shrink-0 rounded-full bg-primary/70 animate-in fade-in-0 duration-100" />
                  )}
                </button>
              </Tip>
            </div>
          </ContextMenuTrigger>

          <ContextMenuContent
            className="min-w-48"
            onCloseAutoFocus={(e) => {
              if (!madeNote.current) return;
              madeNote.current = false;
              e.preventDefault();
            }}
          >
            <ContextMenuItem onClick={() => navigateToFolder(entry.path)}>
              <FolderOpen className="mr-2 h-4 w-4" />
              Open folder
              <ContextMenuShortcut>Double-click</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={() => openFolderInNewTab(entry.path)}>
              <NewTabIcon className="mr-2 h-4 w-4" />
              Open in new tab
              <ContextMenuShortcut>{formatClick("mod")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={() => openFolderToSide(entry.path)}>
              <ColumnsIcon className="mr-2 h-4 w-4" />
              Open to the side
              <ContextMenuShortcut>{formatClick("alt")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => {
                madeNote.current = true;
                void createNote(entry.path);
              }}
            >
              <PlusIcon className="mr-2 h-4 w-4" />
              New note
            </ContextMenuItem>
            <ContextMenuItem onClick={() => openCreateFolder(entry.path)}>
              <Folder className="mr-2 h-4 w-4" />
              New folder
            </ContextMenuItem>
            <ContextMenuSeparator />
            {isPinned ? (
              <ContextMenuItem onClick={() => unpinNote(entry.path)}>
                <PinOffIcon className="mr-2 h-4 w-4" />
                Unpin folder
              </ContextMenuItem>
            ) : (
              <ContextMenuItem onClick={() => pinNote(entry.path)}>
                <DrawingPinFilledIcon className="mr-2 h-4 w-4" />
                Pin folder
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => openRename(entry.path, true)}>
              <PencilIcon className="mr-2 h-4 w-4" />
              Rename folder
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => revealInFileManager(entry.path)}>
              <FolderSearchIcon className="mr-2 h-4 w-4" />
              Reveal in file manager
            </ContextMenuItem>
            <ContextMenuItem onClick={() => void copyPath(entry.path)}>
              <ClipboardCopyIcon className="mr-2 h-4 w-4" />
              Copy path
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              variant="destructive"
              onClick={() => openDelete(entry.path, entry.name, true)}
            >
              <TrashIcon className="h-4 w-4 mr-2" />
              Delete folder
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>

        {/* Expanding a folder is frequent, so it is quick (see SIDEBAR_COLLAPSE),
            on grid rows and opacity (no per-frame measuring). */}
        {childrenMounted && children.length > 0 && (
            <div
              className={cn(
                SIDEBAR_COLLAPSE,
                childrenOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
              onTransitionEnd={(e) => {
                if (e.target === e.currentTarget && !expanded) setChildrenMounted(false);
              }}
            >
              <div className="min-h-0 overflow-hidden">
              <div className="ml-[17px] pl-2 relative pb-0.5 mt-0.5 rounded-md">
                <div className="absolute top-0 bottom-1 left-0 w-px bg-sidebar-foreground/15" />
                
                <div className="flex flex-col gap-0.5">
                  {children.map((child) => (
                    <FileTreeNode 
                      key={child.path} 
                      entry={child} 
                      isDraggingId={isDraggingId}
                      dropTarget={dropTarget}
                      onMouseDown={onMouseDown}
                      onToggleFolder={onToggleFolder}
                    />
                  ))}
                </div>
              </div>
              </div>
            </div>
          )}
      </div>
    );
  }

  const isActive = shown === "focused";

  return (
    <ContextMenu>
      <ContextMenuTrigger className="group/menu">
        <div className={cn("relative group/note", isDraggingThis && "opacity-35")}>
          <Tip label={<NoteTipLabel path={entry.path} title={entry.name} />} side="right">
            <button
              onClick={handleClick}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), openNote(entry.path, "tab"))}
              onMouseDown={handleMouseDown}
              onMouseEnter={() => prefetchNote(entry.path)}
              data-shown={shown ?? undefined}
              className={cn(
                "flex items-center w-full rounded-lg py-[7px] px-2.5 text-sm tracking-[-0.005em] text-left transition-colors cursor-pointer",
                isActive ? "font-[450]" : "font-normal",
                shown ? SHOWN_ROW[shown] : PLAIN_ROW,
              )}
            >
              {/* A heavier line beside the active name's heavier text. */}
              <FileIcon path={entry.path} plain={false} className={cn("mr-1.5 size-3.5 shrink-0", isActive && "[stroke-width:2.25]")} richClassName="size-4" />
              <MarqueeText disabled={!!isDraggingId}>{label(entry.path, entry.name)}</MarqueeText>
            </button>
          </Tip>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={() => openNote(entry.path, "tab")}>
          <NewTabIcon className="mr-2 h-4 w-4" />
          Open in new tab
          <ContextMenuShortcut>{formatClick("mod")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => openNote(entry.path, "side")}>
          <ColumnsIcon className="mr-2 h-4 w-4" />
          Open to the side
          <ContextMenuShortcut>{formatClick("alt")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        {isPinned ? (
          <ContextMenuItem onClick={() => unpinNote(entry.path)}>
            <PinOffIcon className="mr-2 h-4 w-4" />
            Unpin note
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onClick={() => pinNote(entry.path)}>
            <DrawingPinFilledIcon className="mr-2 h-4 w-4" />
            Pin note
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => openRename(entry.path)}>
          <PencilIcon className="mr-2 h-4 w-4" />
          Rename file
          <ContextMenuShortcut>{formatShortcut(bindingFor("rename-file")!)}</ContextMenuShortcut>
        </ContextMenuItem>
        {!isPdfPath(entry.path) && (
          <ContextMenuItem onClick={() => duplicateNote(entry.path)}>
            <CopyIcon className="mr-2 h-4 w-4" />
            Duplicate
          </ContextMenuItem>
        )}
        {isPdfPath(entry.path) && (
          <ContextMenuItem onClick={() => void createNoteFromPdf(entry.path)}>
            <FilePenIcon className="mr-2 h-4 w-4" />
            Create Markdown note
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => revealInFileManager(entry.path)}>
          <FolderSearchIcon className="mr-2 h-4 w-4" />
          Reveal in file manager
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copyPath(entry.path)}>
          <ClipboardCopyIcon className="mr-2 h-4 w-4" />
          Copy path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onClick={() => openDelete(entry.path, label(entry.path, entry.name))}
        >
          <TrashIcon className="h-4 w-4 mr-2" />
          Delete note
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
