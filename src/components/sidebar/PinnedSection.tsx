import { shownIn } from "@/lib/tabs";
import { isPdfPath } from "@/lib/paths";
import { Tip } from "@/components/ui/tooltip";
import { MarqueeText } from "@/components/ui/marquee-text";
import {
  Pencil as PencilIcon,
  Copy as CopyIcon,
  FilePen as FilePenIcon,
  PinOff as PinOffIcon,
  Trash2 as TrashIcon,
  ChevronDown,
  PanelTop as NewTabIcon,
  Columns2 as ColumnsIcon,
  FolderSearch as FolderSearchIcon,
  ClipboardCopy as ClipboardCopyIcon,
} from "lucide-react";
import { useStore } from "@/store";
import { FileIcon } from "@/components/FileIcon";
import { KindIcon } from "@/components/KindIcon";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { SectionPresence } from "./SectionPresence";
import { NoteTipLabel } from "./NoteTipLabel";
import { useNoteLabel } from "@/lib/noteLabel";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, SIDEBAR_CHEVRON, SIDEBAR_COLLAPSE, SIDEBAR_HEADING, SIDEBAR_HOVER, SIDEBAR_ROW, SIDEBAR_SECTION, SIDEBAR_SHOWN_ROW } from "@/lib/utils";
import { keepOnDoubleClick } from "@/lib/doubleOpen";
import { bindingFor, formatClick, formatShortcut } from "@/lib/keybindings";
import { copyPath, revealInFileManager } from "@/lib/fileActions";
import { createNoteFromPdf } from "@/lib/pdfNote";
import type { NoteCard } from "@/types";

export function PinnedSection() {
  const selectNote = useStore((state) => state.selectNote);
  const navigateToFolder = useStore((state) => state.navigateToFolder);
  const pinnedNotes = useStore((state) => state.pinnedNotes);
  const unpinNote = useStore((state) => state.unpinNote);
  const isVaultsLoading = useStore((state) => state.isVaultLoading);
  const isPinnedLoaded = useStore((state) => state.isPinnedLoaded);
  const pinnedNotesCollapsed = useStore((state) => state.pinnedNotesCollapsed);
  const togglePinnedNotesCollapsed = useStore((state) => state.togglePinnedNotesCollapsed);

  const section = (
    <div className={cn(SIDEBAR_SECTION, "px-1.5")}>
      <button
        type="button"
        onClick={() => togglePinnedNotesCollapsed()}
        aria-expanded={!pinnedNotesCollapsed}
        className={cn(SIDEBAR_HEADING, SIDEBAR_HOVER, "flex h-8 w-full cursor-pointer items-center rounded-lg px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50")}
      >
        Pinned
        <ChevronDown aria-hidden className={cn("ml-auto size-3.5 shrink-0", SIDEBAR_CHEVRON, pinnedNotesCollapsed && "-rotate-90")} />
      </button>

      <div
        className={cn(
          SIDEBAR_COLLAPSE,
          !pinnedNotesCollapsed ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        )}
      >
        <div className="overflow-hidden">
          {/* As tall as its pins, and never so tall that the notes below have no room. */}
          <div className="max-h-[40vh] overflow-y-auto pt-1">
            {isVaultsLoading ? (
              <div className="space-y-4 px-2.5 py-2">
                <Skeleton className="h-4 w-full rounded-md" />
                <Skeleton className="h-4 w-full rounded-md" />
              </div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {pinnedNotes.map((note: NoteCard) => (
                  <PinnedItem
                    key={note.path}
                    path={note.path}
                    name={note.title}
                    folder={note.is_dir}
                    onClick={() => (note.is_dir ? navigateToFolder(note.path) : void selectNote(note.path))}
                    onUnpin={() => unpinNote(note.path)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  // What a folder opens with is just there. Only the first pin after that, and the last one to go, move what is below.
  if (!isPinnedLoaded) return isVaultsLoading ? <div className="shrink-0">{section}</div> : null;
  return <SectionPresence at="top" show={pinnedNotes.length > 0}>{section}</SectionPresence>;
}

/**
 * One pinned thing. A folder is a single row that opens its overview: what is
 * in it is in the tree right below, and would crowd out the other pins.
 */
function PinnedItem({
  path,
  name,
  folder = false,
  onClick,
  onUnpin,
}: {
  path: string;
  name: string;
  folder?: boolean;
  onClick: () => void;
  onUnpin: () => void;
}) {
  const duplicateNote = useStore((state) => state.duplicateNote);
  const openRename = useStore((state) => state.openRename);
  const openNote = useStore((state) => state.openNote);
  const openDelete = useStore((state) => state.openDelete);
  const openFolderInNewTab = useStore((state) => state.openFolderInNewTab);
  const openFolderToSide = useStore((state) => state.openFolderToSide);
  const shown = useStore((state) => shownIn(state.tabsState, path));
  const active = shown === "focused";
  const noteLabel = useNoteLabel();
  const label = folder ? name : noteLabel(path, name);
  const openInNewTab = () => (folder ? openFolderInNewTab(path) : void openNote(path, "tab"));
  const openToSide = () => (folder ? openFolderToSide(path) : void openNote(path, "side"));
  // Its row already says all there is about a folder at the root.
  const tip = !folder ? <NoteTipLabel path={path} title={name} /> : path !== name ? path : undefined;

  return (
    <ContextMenu>
      <ContextMenuTrigger className="group/menu">
        <div className="relative group/note">
          <Tip label={tip} side="right">
            <button
              // The same keys as in the tree below. A folder has nothing to unfold here, so a plain click opens it.
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) openInNewTab();
                else if (e.altKey) openToSide();
                else if (folder) onClick();
                else keepOnDoubleClick(e, path, onClick);
              }}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), openInNewTab())}
              className={cn(
                "flex items-center w-full rounded-lg py-[7px] px-2.5 text-sm text-left transition-colors cursor-pointer",
                active ? "font-[450]" : "font-normal",
                shown ? SIDEBAR_SHOWN_ROW[shown] : SIDEBAR_ROW,
              )}
            >
              {/* A heavier line beside the active name's heavier text. */}
              {folder ? (
                <KindIcon kind="folder" className={cn("mr-1.5 size-4 shrink-0", active && "[stroke-width:2.25]")} />
              ) : (
                <FileIcon path={path} plain={false} className={cn("mr-1.5 size-3.5 shrink-0", active && "[stroke-width:2.25]")} richClassName="size-4" />
              )}
              <MarqueeText>{label}</MarqueeText>
            </button>
          </Tip>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={openInNewTab}>
          <NewTabIcon className="mr-2 h-4 w-4" />
          Open in new tab
          <ContextMenuShortcut>{formatClick("mod")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={openToSide}>
          <ColumnsIcon className="mr-2 h-4 w-4" />
          Open to the side
          <ContextMenuShortcut>{formatClick("alt")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onUnpin()}>
          <PinOffIcon className="mr-2 h-4 w-4" />
          {folder ? "Unpin folder" : "Unpin note"}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => openRename(path, folder)}>
          <PencilIcon className="mr-2 h-4 w-4" />
          {folder ? "Rename folder" : "Rename file"}
          <ContextMenuShortcut>{formatShortcut(bindingFor("rename-file")!)}</ContextMenuShortcut>
        </ContextMenuItem>
        {!folder && !isPdfPath(path) && (
          <ContextMenuItem onClick={() => duplicateNote(path)}>
            <CopyIcon className="mr-2 h-4 w-4" />
            Duplicate
          </ContextMenuItem>
        )}
        {!folder && isPdfPath(path) && (
          <ContextMenuItem onClick={() => void createNoteFromPdf(path)}>
            <FilePenIcon className="mr-2 h-4 w-4" />
            Create Markdown note
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => revealInFileManager(path)}>
          <FolderSearchIcon className="mr-2 h-4 w-4" />
          Reveal in file manager
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copyPath(path)}>
          <ClipboardCopyIcon className="mr-2 h-4 w-4" />
          Copy path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => openDelete(path, label, folder)}>
          <TrashIcon className="mr-2 h-4 w-4" />
          {folder ? "Delete folder" : "Delete note"}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
