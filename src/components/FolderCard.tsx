import {
  FolderOpen,
  Pencil as PencilIcon,
  Pin as PinIcon,
  PanelTop as NewTabIcon,
  PinOff as PinOffIcon,
  Trash2 as TrashIcon,
  Columns2 as ColumnsIcon,
  FolderSearch as FolderSearchIcon,
  ClipboardCopy as ClipboardCopyIcon,
} from "lucide-react";
import { Fragment, useCallback, type KeyboardEvent, type MouseEvent } from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { CardTip } from "@/components/ui/tooltip";
import { KindIcon } from "@/components/KindIcon";
import { useStore } from "@/store";
import { isPdfPath } from "@/lib/paths";
import { formatClick } from "@/lib/keybindings";
import { copyPath, revealInFileManager } from "@/lib/fileActions";
import type { VaultEntry } from "@/types";

interface FolderCardProps {
  folder: VaultEntry;
}

export function FolderCard({ folder }: FolderCardProps) {
  const setCurrentFolder = useStore((state) => state.setCurrentFolder);
  const openRename = useStore((state) => state.openRename);
  const openFolderInNewTab = useStore((state) => state.openFolderInNewTab);
  const openFolderToSide = useStore((state) => state.openFolderToSide);
  const openDelete = useStore((state) => state.openDelete);
  const pinNote = useStore((state) => state.pinNote);
  const unpinNote = useStore((state) => state.unpinNote);
  const pinned = useStore((state) => state.pinnedNotePaths.includes(folder.path));

  const handleClick = useCallback((e: MouseEvent | KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) openFolderInNewTab(folder.path);
    else if (e.altKey) openFolderToSide(folder.path);
    else setCurrentFolder(folder.path);
  }, [folder.path, setCurrentFolder, openFolderInNewTab, openFolderToSide]);

  const rich = useStore((state) => state.iconStyle === "rich");

  const children = folder.children ?? [];
  const folderCount = children.filter((c) => c.is_dir).length;
  const pdfCount = children.filter((c) => !c.is_dir && isPdfPath(c.path)).length;
  const noteCount = children.length - folderCount - pdfCount;
  const counts = [[noteCount, "note"], [pdfCount, "PDF"], [folderCount, "folder"]] as const;
  const shown = counts.filter(([count]) => count > 0);

  return (
    <ContextMenu>
      <ContextMenuTrigger className="group/menu block h-full">
        <CardTip name={folder.name}>
          <div
            data-folder-card
            onClick={handleClick}
            tabIndex={0}
            role="button"
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleClick(e);
              }
            }}
            className="
              group relative flex flex-col gap-1.5 text-left w-full h-full
              rounded-lg p-3 cursor-pointer
              bg-card border border-border/70 shadow-xs
              transition-[border-color,background-color] duration-100
              hover:border-foreground/15 hover:bg-accent/20
              group-data-[state=open]/menu:border-foreground/15 group-data-[state=open]/menu:bg-accent/30
              active:bg-accent/30
              focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50
            "
          >
            {rich && <KindIcon kind="folder" large className="-ml-0.5 size-14" />}
            {/* Icon + Title */}
            <div className="flex items-center gap-2">
              {!rich && <KindIcon kind="folder" className="size-4 text-primary/70 shrink-0" />}
              <span data-truncate className="text-base font-semibold text-foreground leading-tight line-clamp-1 [overflow-wrap:anywhere]">
                {folder.name}
              </span>
            </div>

            {/* What it holds */}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground/80 tabular-nums">
              {shown.map(([count, kind], i) => (
                <Fragment key={kind}>
                  {i > 0 && <span aria-hidden className="h-3 w-px bg-border" />}
                  <span>{count} {kind}{count !== 1 ? "s" : ""}</span>
                </Fragment>
              ))}
              {shown.length === 0 && <span>Empty</span>}
            </div>
          </div>
        </CardTip>
      </ContextMenuTrigger>

      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={() => setCurrentFolder(folder.path)}>
          <FolderOpen className="mr-2 h-4 w-4" />
          Open folder
        </ContextMenuItem>
        <ContextMenuItem onClick={() => openFolderInNewTab(folder.path)}>
          <NewTabIcon className="mr-2 h-4 w-4" />
          Open in new tab
          <ContextMenuShortcut>{formatClick("mod")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => openFolderToSide(folder.path)}>
          <ColumnsIcon className="mr-2 h-4 w-4" />
          Open to the side
          <ContextMenuShortcut>{formatClick("alt")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        {pinned ? (
          <ContextMenuItem onClick={() => unpinNote(folder.path)}>
            <PinOffIcon className="mr-2 h-4 w-4" />
            Unpin folder
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onClick={() => pinNote(folder.path)}>
            <PinIcon className="mr-2 h-4 w-4" />
            Pin folder
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={() => openRename(folder.path, true)}
        >
          <PencilIcon className="mr-2 h-4 w-4" />
          Rename folder
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => revealInFileManager(folder.path)}>
          <FolderSearchIcon className="mr-2 h-4 w-4" />
          Reveal in file manager
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copyPath(folder.path)}>
          <ClipboardCopyIcon className="mr-2 h-4 w-4" />
          Copy path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          variant="destructive"
          onClick={() => openDelete(folder.path, folder.name, true)}
        >
          <TrashIcon className="mr-2 h-4 w-4" />
          Delete folder
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
