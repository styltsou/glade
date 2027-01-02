import { ArrowLeftRight, Calendar1, CalendarDays, ChevronsUpDown, CloudUpload, FolderSearch, LayoutGrid, Network, Pin, PinOff, X } from "lucide-react";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "@/store";
import { ActionIcon } from "@/components/ActionIcon";
import { KindIcon } from "@/components/KindIcon";
import { openSyncSettings } from "@/components/SettingsDialog";
import { baseName } from "@/lib/paths";
import { RISE } from "@/lib/surfaces";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * The open folder's name and what can be done with it, at the foot of the sidebar,
 * opening upward. What concerns the whole app is in MainMenu, in the window bar.
 */
export function FolderMenu({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const path = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const pinned = useStore((s) => !!s.home?.pinned_folders.some((f) => f.path === path));
  // Once it syncs, the icon beside this menu has what there is to do.
  const canSync = useStore((s) => !!s.sync && !s.sync.folder);
  const openSwitcher = useStore((s) => s.openSwitcher);
  const pinFolder = useStore((s) => s.pinFolder);
  const unpinFolder = useStore((s) => s.unpinFolder);
  const closeTarget = useStore((s) => s.closeTarget);
  if (path === null) return null;
  const label = baseName(path);

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        aria-label={`${label} menu`}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-[13px] font-semibold tracking-[-0.01em] outline-none hover:bg-foreground/[0.07] data-[state=open]:bg-foreground/[0.11]"
      >
        <KindIcon kind="folder" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{label}</span>
        <ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="min-w-[max(14rem,var(--radix-dropdown-menu-trigger-width))]"
        data-no-drag
        // It rises straight up out of its row, rather than growing from a corner.
        // (Inline: the shared popup motion is set by attribute selectors that
        // utility classes can't override.)
        style={RISE}
        onCloseAutoFocus={(e) => {
          // A new daily note or its dialog may have the focus already.
          if (document.activeElement && document.activeElement !== document.body) e.preventDefault();
        }}
      >
        <DropdownMenuItem onSelect={() => {
          useStore.getState().hideHome();
          useStore.getState().openFolderTab(null);
        }}>
          <ActionIcon action="folder-overview" line={LayoutGrid} className="size-4" /> Folder overview
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useStore.getState().openGraph()}>
          <ActionIcon action="open-graph" line={Network} className="size-4" /> Open graph
          <DropdownMenuShortcut>{formatShortcut(bindingFor("open-graph")!)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useStore.getState().openCalendar()}>
          <ActionIcon action="open-calendar" line={CalendarDays} className="size-4" /> Open calendar
          <DropdownMenuShortcut>{formatShortcut(bindingFor("open-calendar")!)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void useStore.getState().openDaily()}>
          <ActionIcon action="daily-note" line={Calendar1} className="size-4" /> Today's daily note
          <DropdownMenuShortcut>{formatShortcut(bindingFor("daily-note")!)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {pinned ? (
          <DropdownMenuItem onSelect={() => unpinFolder(path)}>
            <ActionIcon action="unpin-folder" line={PinOff} className="size-4" /> <span className="max-w-56 truncate">Unpin “{label}”</span>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => pinFolder(path)}>
            <ActionIcon action="pin-folder" line={Pin} className="size-4" /> <span className="max-w-56 truncate">Pin “{label}”</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => {
          invoke("plugin:opener|reveal_item_in_dir", { paths: [path] }).catch(() => {});
        }}>
          <ActionIcon action="reveal-folder" line={FolderSearch} className="size-4" /> Reveal in file manager
        </DropdownMenuItem>
        {canSync && (
          <DropdownMenuItem onSelect={openSyncSettings}>
            <ActionIcon action="sync-folder" line={CloudUpload} className="size-4" /> Sync this folder
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openSwitcher}>
          <ActionIcon action="open-folder" line={ArrowLeftRight} className="size-4" /> Switch folder
          <DropdownMenuShortcut>{formatShortcut(bindingFor("open-recent")!)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={closeTarget}>
          <ActionIcon action="close-folder" line={X} className="size-4" /> <span className="max-w-56 truncate">Close “{label}”</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
