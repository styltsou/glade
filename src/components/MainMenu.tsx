import { Fragment, useState } from "react";
import { AboutDialog } from "@/components/AboutDialog";
import { menuCommand, openCommandPalette, runCommand, type CommandId } from "@/components/CommandPalette";
import { MainMenuIcon } from "@/components/MainMenuIcon";
import { ShortcutText } from "@/components/ui/kbd";
import { bindingFor } from "@/lib/keybindings";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** A command, or one with a shorter name than in the palette, where its menu says the rest. */
type Entry = CommandId | [CommandId, label: string];

/** Each menu's groups, with a line between them. */
const MENUS: { label: string; groups: Entry[][] }[] = [
  {
    label: "File",
    groups: [
      ["new-note", "new-board", "new-folder"],
      ["open-folder", ["open-file", "Open file"], ["open-recent", "Open recent"]],
      ["rename-file", "duplicate-note", "delete"],
      [["new-tab", "New tab"], ["close-tab", "Close tab"], "reopen-closed-tab"],
    ],
  },
  {
    label: "View",
    groups: [
      ["toggle-sidebar", "toggle-assistant", "split-right"],
      ["toggle-edit-mode", "toggle-raw-mode", "toggle-toc", "toggle-references"],
      ["change-theme", "change-mode"],
    ],
  },
  {
    label: "Go",
    groups: [
      ["go-back", "go-forward"],
      [["toggle-home", "Home"], "folder-overview", ["open-graph", "Graph"], ["open-calendar", "Calendar"]],
      ["daily-note", "previous-daily-note", "next-daily-note"],
    ],
  },
];

/**
 * The app's own menu, first in the window bar whatever is open. Its commands are the
 * palette's; one that doesn't apply now is dimmed, so the others keep their places.
 * What acts on the open folder is in FolderMenu, at the foot of the sidebar.
 */
export function MainMenu({ className, onOpenChange }: { className?: string; onOpenChange?: (open: boolean) => void }) {
  const [aboutOpen, setAboutOpen] = useState(false);
  const inFolder = useStore((s) => s.target?.kind === "folder");

  return (
    <>
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          aria-label="Main menu"
          className={cn("data-[state=open]:bg-foreground/[0.11] data-[state=open]:text-foreground", className)}
        >
          <MainMenuIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="min-w-44"
          data-no-drag
          onCloseAutoFocus={(e) => {
            // What was picked may have moved the focus already, to a dialog or a new note's title.
            if (document.activeElement && document.activeElement !== document.body) e.preventDefault();
          }}
        >
          {MENUS.map(({ label, groups }) => (
            <Submenu key={label} label={label}>
              {groups.map((entries, i) => (
                <Fragment key={i}>
                  {i > 0 && <DropdownMenuSeparator />}
                  {entries.map((entry) => <CommandItem key={String(entry)} entry={entry} />)}
                </Fragment>
              ))}
              {/* Not in the palette: it is rare, and Home is the quick way out. */}
              {label === "File" && <>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!inFolder} onSelect={() => void useStore.getState().closeTarget()}>Close folder</DropdownMenuItem>
              </>}
            </Submenu>
          ))}
          <Submenu label="Help">
            <DropdownMenuItem onSelect={openCommandPalette}>
              Command palette
              <Hint command="toggle-command-palette" />
            </DropdownMenuItem>
            <CommandItem entry="show-shortcuts" />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setAboutOpen(true)}>About Glade</DropdownMenuItem>
          </Submenu>
          <DropdownMenuSeparator />
          <CommandItem entry="open-settings" />
        </DropdownMenuContent>
      </DropdownMenu>
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </>
  );
}

function Submenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        {/* Lifted by its padding and border, so its first row lines up with the one it opens from. */}
        <DropdownMenuSubContent alignOffset={-5} className="min-w-56" data-no-drag>{children}</DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function CommandItem({ entry }: { entry: Entry }) {
  const [id, name] = typeof entry === "string" ? [entry] : entry;
  const { label, enabled, offered, shortcut } = menuCommand(id);
  if (!offered) return null;
  return (
    <DropdownMenuItem disabled={!enabled} onSelect={() => runCommand(id)}>
      {name ?? label}
      <Hint command={shortcut} />
    </DropdownMenuItem>
  );
}

function Hint({ command }: { command: Parameters<typeof bindingFor>[0] }) {
  const binding = bindingFor(command);
  return binding ? <DropdownMenuShortcut className="pl-6"><ShortcutText shortcut={binding} /></DropdownMenuShortcut> : null;
}
