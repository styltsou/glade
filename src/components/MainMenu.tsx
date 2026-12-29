import { useState } from "react";
import { FileText, FolderOpen, History, Home, Info, Keyboard, Settings } from "lucide-react";
import { AboutDialog } from "@/components/AboutDialog";
import { MainMenuIcon } from "@/components/MainMenuIcon";
import { openSettings } from "@/components/SettingsDialog";
import { openShortcuts } from "@/components/ShortcutsDialog";
import { bindingFor, formatShortcut, type GlobalCommand } from "@/lib/keybindings";
import { useStore } from "@/store";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * The app's own menu, first in the window bar whatever is open. What acts on the
 * open folder is in FolderMenu, at the foot of the sidebar.
 */
export function MainMenu({ className, onOpenChange }: { className?: string; onOpenChange?: (open: boolean) => void }) {
  const folderOpen = useStore((s) => s.target?.kind === "folder");
  const showHome = useStore((s) => s.showHome);
  const openSwitcher = useStore((s) => s.openSwitcher);
  const pickFolder = useStore((s) => s.pickFolder);
  const pickFile = useStore((s) => s.pickFile);
  const [aboutOpen, setAboutOpen] = useState(false);

  return (
    <>
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          aria-label="Main menu"
          className={cn("data-[state=open]:bg-foreground/[0.11] data-[state=open]:text-foreground", className)}
        >
          <MainMenuIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56" data-no-drag>
          <DropdownMenuItem onSelect={showHome}>
            <Home className="size-4" /> Home
            <Hint command="toggle-home" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={pickFolder}>
            <FolderOpen className="size-4" /> {folderOpen ? "Open another folder…" : "Open folder…"}
            <Hint command="open-folder" />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={pickFile}>
            <FileText className="size-4" /> Open a file…
            <Hint command="open-file" />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={openSwitcher}>
            <History className="size-4" /> Recent folders and files
            <Hint command="open-recent" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={openShortcuts}>
            <Keyboard className="size-4" /> Keyboard shortcuts
            <Hint command="show-shortcuts" />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={openSettings}>
            <Settings className="size-4" /> Settings
            <Hint command="open-settings" />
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

function Hint({ command }: { command: GlobalCommand }) {
  return <DropdownMenuShortcut>{formatShortcut(bindingFor(command)!)}</DropdownMenuShortcut>;
}
