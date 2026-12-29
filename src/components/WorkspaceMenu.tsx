import { useState } from "react";
import { ChevronDown, ChevronsUpDown, FileText, Home, Info, Network, Pin, PinOff, FolderSearch, FolderOpen, LayoutGrid, Settings, X } from "lucide-react";
import { AboutDialog } from "@/components/AboutDialog";
import { openSettings } from "@/components/SettingsDialog";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "@/store";
import { KindIcon } from "@/components/KindIcon";
import { baseName } from "@/lib/paths";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The sidebar menu's motion: a short rise from its bottom edge. */
const RISE = {
  transformOrigin: "bottom center",
  "--tw-enter-translate-y": "6px",
  "--tw-exit-translate-y": "6px",
} as React.CSSProperties;

/**
 * Workspace actions: at the foot of the sidebar, opening upward, and in the
 * window bar when there is no sidebar to show it (it is collapsed, or no folder
 * is open).
 */
export function WorkspaceMenu({
  folder = false,
  className,
  placement = "bar",
  onOpenChange,
}: {
  folder?: boolean;
  className?: string;
  placement?: "bar" | "sidebar";
  onOpenChange?: (open: boolean) => void;
}) {
  const inSidebar = placement === "sidebar";
  const target = useStore((s) => s.target);
  const home = useStore((s) => s.home);
  const showHome = useStore((s) => s.showHome);
  const openSwitcher = useStore((s) => s.openSwitcher);
  const pickFolder = useStore((s) => s.pickFolder);
  const pickFile = useStore((s) => s.pickFile);
  const pinFolder = useStore((s) => s.pinFolder);
  const unpinFolder = useStore((s) => s.unpinFolder);
  const closeTarget = useStore((s) => s.closeTarget);
  const [aboutOpen, setAboutOpen] = useState(false);
  const folderTarget = folder && target?.kind === "folder" ? target : null;
  const pinned = !!folderTarget && !!home?.pinned_folders.some((f) => f.path === folderTarget.path);
  const label = folderTarget ? baseName(folderTarget.path) : "Glade";

  return (
    <>
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        aria-label={`${label} menu`}
        className={cn(
          "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-[13px] font-semibold tracking-[-0.01em] outline-none hover:bg-foreground/[0.07] data-[state=open]:bg-foreground/[0.11]",
          className,
        )}
      >
        {inSidebar && <KindIcon kind="folder" className="size-4 shrink-0 text-muted-foreground" />}
        <span className="truncate">{label}</span>
        {inSidebar ? (
          <ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform duration-100 ease-[var(--ease-ui)] [[data-state=open]_&]:rotate-180" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={inSidebar ? "top" : "bottom"}
        align="start"
        className="min-w-[max(14rem,var(--radix-dropdown-menu-trigger-width))]"
        data-no-drag
        // From the foot of the sidebar it rises straight up out of its row, rather
        // than growing from a corner. (Inline: the shared popup motion is set by
        // attribute selectors that utility classes can't override.)
        style={inSidebar ? RISE : undefined}
      >
        <DropdownMenuItem onSelect={showHome}>
          <Home className="size-4" /> Home
          <DropdownMenuShortcut>{formatShortcut(bindingFor("toggle-home")!)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openSwitcher}>
          <FolderOpen className="size-4" /> Show recent folders and files
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={pickFolder}>
          <FolderOpen className="size-4" /> {target?.kind === "folder" ? "Open another folder…" : "Open folder…"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={pickFile}>
          <FileText className="size-4" /> Open a file…
        </DropdownMenuItem>
        {folderTarget && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => {
              useStore.getState().hideHome();
              useStore.getState().openFolderTab(null);
            }}>
              <LayoutGrid className="size-4" /> Folder overview
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useStore.getState().openGraph()}>
              <Network className="size-4" /> Open graph
              <DropdownMenuShortcut>{formatShortcut(bindingFor("open-graph")!)}</DropdownMenuShortcut>
            </DropdownMenuItem>
            {pinned ? (
              <DropdownMenuItem onSelect={() => unpinFolder(folderTarget.path)}>
                <PinOff className="size-4" /> <span className="max-w-56 truncate">Unpin “{label}”</span>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => pinFolder(folderTarget.path)}>
                <Pin className="size-4" /> <span className="max-w-56 truncate">Pin “{label}”</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => {
              invoke("plugin:opener|reveal_item_in_dir", { paths: [folderTarget.path] }).catch(() => {});
            }}>
              <FolderSearch className="size-4" /> Reveal in file manager
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={closeTarget}>
              <X className="size-4" /> <span className="max-w-56 truncate">Close “{label}”</span>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openSettings}>
          <Settings className="size-4" /> Settings
          <DropdownMenuShortcut>{formatShortcut(bindingFor("open-settings")!)}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setAboutOpen(true)}>
          <Info className="size-4" /> About Glade
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </>
  );
}
