import { isBoardNote, parseBoard } from "@/lib/board";
import type { NoteData } from "@/types";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { Command as CommandPrimitive, defaultFilter } from "cmdk";
import {
  ArrowDown as ArrowDownIcon,
  ArrowLeft as ArrowLeftIcon,
  Sparkles as SparklesIcon,
  ArrowRight as ArrowRightIcon,
  ArrowUp as ArrowUpIcon,
  Check as CheckIcon,
  Monitor as MonitorIcon,
  BookOpen as BookOpenIcon,
  Calendar1 as Calendar1Icon,
  CalendarDays as CalendarDaysIcon,
  Link2 as Link2Icon,
  Code as CodeIcon,
  Cloud as CloudIcon,
  Columns2 as Columns2Icon,
  Copy as CopyIcon,
  CornerDownLeft as CornerDownLeftIcon,
  Keyboard as KeyboardIcon,
  LayoutGrid as LayoutGridIcon,
  Network as NetworkIcon,
  Delete as DeleteKeyIcon,
  Eye as EyeIcon,
  Globe as GlobeIcon,
  FilePen as FilePenIcon,
  FilePlus as FilePlusIcon,
  SquareKanban as SquareKanbanIcon,
  FileText as FileTextIcon,
  FolderOpen as FolderOpenIcon,
  FolderPlus as FolderPlusIcon,
  History as HistoryIcon,
  Home as HomeIcon,
  ListPlus as ListPlusIcon,
  Moon as MoonIcon,
  Palette as PaletteIcon,
  PanelLeft as PanelLeftIcon,
  Pencil as PencilIcon,
  PencilLine as PencilLineIcon,
  Pause as PauseIcon,
  Play as PlayIcon,
  RefreshCw as RefreshCwIcon,
  Search as SearchIcon,
  Sun as SunIcon,
  Trash2 as TrashIcon,
  Settings as SettingsIcon,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { HighlightedText } from "./command-palette/HighlightedText";
import { ActionIcon, type Action } from "@/components/ActionIcon";
import { KindIcon } from "@/components/KindIcon";
import { useStore } from "@/store";
import { useAssistant } from "@/store/assistant";
import { AI_ENABLED } from "@/lib/features";
import { useShallow } from "zustand/react/shallow";
import { activeTab, focusedGroup, historyTarget } from "@/lib/tabs";
import { flattenNotes } from "@/lib/notes";
import { dailySettings, nearestDaily } from "@/lib/dailyNotes";
import { rankFiles, searchTerms } from "@/lib/fileSearch";
import { isTagQuery, matchesTagQuery, parseTagQuery, tagToken } from "@/lib/tagQuery";
import { FILE_TYPES, parseTypeQuery, type FileType } from "@/lib/typeQuery";
import { isAbsolutePath } from "@/lib/links";
import { baseName, dirName, isPdfPath } from "@/lib/paths";
import { isListed } from "@/lib/shownFiles";
import { createNoteFromPdf } from "@/lib/pdfNote";
import {
  KEYBINDINGS,
  bindingFor,
  formatShortcut,
  isMac,
  matchesShortcut,
  shortcutKeys,
  tabJumpTarget,
  type GlobalCommand,
} from "@/lib/keybindings";
import type { NoteSearchResult } from "@/types";
import { cn } from "@/lib/utils";
import { themes, type ThemeId, type ThemeMode } from "@/themes";
import { applyToDOM, resolveMode } from "@/store/slices/themeSlice";
import { ThemeSwatch } from "@/components/ThemeSwatch";
import { openShortcuts } from "@/components/ShortcutsDialog";
import { openSettings, openSyncSettings } from "@/components/SettingsDialog";

type PaletteMode = "search" | "commands" | "themes" | "modes";
const isPicker = (m: PaletteMode) => m === "themes" || m === "modes";

export type CommandId =
  | Exclude<GlobalCommand, "toggle-command-palette">
  | "duplicate-note"
  | "save-web-page"
  | "new-board"
  | "open-calendar"
  | "previous-daily-note"
  | "next-daily-note"
  | "pdf-to-note"
  | "add-property"
  | "folder-overview"
  | "toggle-appearance"
  | "toggle-references"
  | "change-theme"
  | "change-mode"
  | "sync-now"
  | "sync-pause"
  | "sync-settings"
  | "show-welcome";

type Icon = typeof FileTextIcon;

type CommandDef = {
  /** Stable label used for filtering and selection. */
  label: string;
  icon: Icon;
  searchOnly?: boolean;
} & (
  // Its shaded drawing, where that is not named after the command.
  | { id: Extract<CommandId, Action>; rich?: Action }
  | { id: CommandId; rich: Action }
);

/** The group about what the focused pane shows. */
const CURRENT = "Current note";
/** The group that makes things, in the folder of what the focused pane shows. */
const CREATE = "Create";

const COMMAND_GROUPS: { heading: string; items: CommandDef[] }[] = [
  {
    heading: CURRENT,
    items: [
      { id: "rename-file", label: "Rename file", icon: PencilLineIcon },
      { id: "duplicate-note", label: "Duplicate note", icon: CopyIcon },
      { id: "pdf-to-note", label: "Create Markdown note from PDF", icon: FilePenIcon },
      { id: "add-property", label: "Add property", icon: ListPlusIcon, searchOnly: true },
      { id: "toggle-toc", label: "Toggle table of contents", icon: BookOpenIcon, searchOnly: true },
      { id: "toggle-references", label: "Toggle links panel", icon: Link2Icon, searchOnly: true },
      { id: "toggle-edit-mode", label: "Toggle reading mode", icon: EyeIcon, rich: "read" },
      { id: "toggle-raw-mode", label: "Toggle raw markdown", icon: CodeIcon },
      { id: "delete", label: "Delete", icon: TrashIcon },
    ],
  },
  {
    heading: CREATE,
    items: [
      { id: "new-note", label: "New note", icon: FilePlusIcon },
      { id: "new-board", label: "New board", icon: SquareKanbanIcon },
      { id: "new-folder", label: "New folder", icon: FolderPlusIcon },
      { id: "save-web-page", label: "Save web page as a note", icon: GlobeIcon },
    ],
  },
  {
    heading: "Navigate",
    items: [
      { id: "go-back", label: "Back", icon: ArrowLeftIcon, searchOnly: true },
      { id: "go-forward", label: "Forward", icon: ArrowRightIcon, searchOnly: true },
      { id: "folder-overview", label: "Folder overview", icon: LayoutGridIcon },
      { id: "open-graph", label: "Open graph", icon: NetworkIcon },
      { id: "open-calendar", label: "Open calendar", icon: CalendarDaysIcon },
      { id: "daily-note", label: "Today's daily note", icon: Calendar1Icon },
      { id: "previous-daily-note", label: "Previous daily note", icon: ArrowLeftIcon, rich: "go-back" },
      { id: "next-daily-note", label: "Next daily note", icon: ArrowRightIcon, rich: "go-forward" },
      { id: "toggle-home", label: "Go to Home", icon: HomeIcon },
      { id: "reopen-closed-tab", label: "Reopen closed tab", icon: HistoryIcon, searchOnly: true },
      { id: "open-recent", label: "Show recent folders and files", icon: HistoryIcon },
      { id: "open-folder", label: "Open folder", icon: FolderOpenIcon },
      { id: "open-file", label: "Open a file", icon: FileTextIcon },
      { id: "sync-now", label: "Sync now", icon: RefreshCwIcon },
      { id: "sync-pause", label: "Pause syncing", icon: PauseIcon, searchOnly: true },
    ],
  },
  {
    heading: "View",
    items: [
      { id: "toggle-sidebar", label: "Toggle sidebar", icon: PanelLeftIcon },
      { id: "toggle-assistant", label: "Toggle AI assistant", icon: SparklesIcon },
      { id: "split-right", label: "Split right", icon: Columns2Icon },
      { id: "open-settings", label: "Settings", icon: SettingsIcon },
      { id: "sync-settings", label: "Sync settings", icon: CloudIcon, searchOnly: true },
      { id: "change-theme", label: "Change theme", icon: PaletteIcon },
      { id: "change-mode", label: "Light, dark or system", icon: MoonIcon, rich: "moon" },
    ],
  },
  {
    heading: "Help",
    items: [
      { id: "show-shortcuts", label: "Keyboard shortcuts", icon: KeyboardIcon },
      { id: "show-welcome", label: "Welcome", icon: SparklesIcon },
    ],
  },
];


const shownAsBoard = (note: NoteData) => isBoardNote(note) && parseBoard(note.body).ok;

/** Where the window is, as far as commands care. */
function commandContext() {
  const s = useStore.getState();
  const inFolder = s.target?.kind === "folder";
  const inWorkspace = !!s.target && !s.homeOpen;
  const group = focusedGroup(s.tabsState);
  // What the focused pane shows: a note, a PDF or a folder below the root.
  const path = inWorkspace ? activeTab(s.tabsState).path : null;
  const pdfPath = path && isPdfPath(path) ? path : null;
  const note = !path || pdfPath ? null : s.activeNote?.path === path ? s.activeNote : s.noteCache[path] ?? null;
  const folder = inWorkspace && inFolder && !path ? s.currentFolder : null;
  // Where new things go: that folder, or the one the note or PDF is in. Undefined is the root.
  const parent = path && !isAbsolutePath(path) ? dirName(path) : "/";
  const createIn = (path ? (parent === "/" ? null : parent) : s.currentFolder) || undefined;
  return { s, inFolder, inWorkspace, note, pdfPath, folder, createIn, group };
}

function isAvailable(id: CommandId): boolean {
  const { s, inFolder, inWorkspace, note, pdfPath, folder, group } = commandContext();
  switch (id) {
    case "new-note":
    case "new-board":
    case "new-folder":
    case "save-web-page":
      return inFolder;
    case "duplicate-note":
    case "add-property":
    case "toggle-references":
    case "toggle-raw-mode":
      return !!note;
    case "toggle-edit-mode":
    case "toggle-toc":
      // A board has no reading mode, and no headings to list.
      return !!note && !(shownAsBoard(note) && !s.isRawMode[note.path]);
    case "delete":
    case "rename-file":
      return !!note || !!pdfPath || !!folder;
    case "pdf-to-note":
      return !!pdfPath;
    case "toggle-sidebar":
      return inFolder && !s.homeOpen;
    case "toggle-assistant":
      return AI_ENABLED && inWorkspace;
    case "new-tab":
      return inWorkspace;
    case "close-tab":
      return inWorkspace && group.tabs.length > 0;
    case "reopen-closed-tab":
      return inWorkspace && s.closedTabs.length > 0;
    case "go-back":
      return inWorkspace && !!historyTarget(s.tabsState, "back");
    case "go-forward":
      return inWorkspace && !!historyTarget(s.tabsState, "forward");
    case "split-right":
      return inWorkspace && s.tabsState.groups.length < 2 && group.tabs.length > 0;
    case "folder-overview":
    case "open-graph":
    case "open-calendar":
    case "daily-note":
      return inFolder;
    case "previous-daily-note":
    case "next-daily-note":
      return !!note && !!s.daily && !!nearestDaily(s.entries, dailySettings(s.daily), note.path, id === "next-daily-note" ? "next" : "previous");
    case "sync-now":
      return inFolder && !!s.sync?.folder && s.sync.folder.state !== "paused";
    case "sync-pause":
      return inFolder && !!s.sync?.folder;
    case "sync-settings":
      return !!s.sync;
    case "show-welcome":
      // Only to look at the first-run screen while developing; release builds don't list it.
      return import.meta.env.DEV;
    default: {
      // Ctrl+1..9 only apply when that tab exists (9 is the last one).
      const jump = tabJumpTarget(id as GlobalCommand);
      if (jump !== null) return inWorkspace && (jump === "last" ? group.tabs.length > 0 : group.tabs.length >= jump);
      return true;
    }
  }
}

/** Label that says what the command will do now. */
function liveLabel(def: CommandDef): string {
  const { s, inFolder, note, pdfPath } = commandContext();
  switch (def.id) {
    case "open-folder":
      // It takes the place of the one this window shows.
      return inFolder ? "Open another folder" : def.label;
    case "toggle-sidebar":
      return s.sidebarCollapsed ? "Show sidebar" : "Hide sidebar";
    case "toggle-toc":
      return note && s.tocOpen[note.path] ? "Hide table of contents" : "Show table of contents";
    case "toggle-references":
      return note && s.referencesOpen[note.path] ? "Hide links panel" : "Show links panel";
    case "toggle-edit-mode":
      return note && (s.noteEditMode[note.path] ?? false) ? "Switch to reading mode" : "Switch to editing mode";
    case "toggle-raw-mode":
      if (!note || !s.isRawMode[note.path]) return "Show raw markdown";
      return shownAsBoard(note) ? "Show board" : "Show rich text";
    case "toggle-appearance":
      return s.resolvedMode === "dark" ? "Switch to light mode" : "Switch to dark mode";
    case "toggle-home":
      return s.homeOpen ? "Close Home" : "Go to Home";
    case "sync-pause":
      return s.sync?.folder?.state === "paused" ? "Resume syncing" : def.label;
    case "delete":
      return pdfPath ? "Delete file" : note ? "Delete note" : "Delete folder";
    case "rename-file":
      return note || pdfPath ? "Rename file" : "Rename folder";
    default:
      return def.label;
  }
}

function liveIcon(def: CommandDef): { line: Icon; action: Action } {
  const { s, note } = commandContext();
  if (def.id === "toggle-appearance") return s.resolvedMode === "dark" ? { line: SunIcon, action: "sun" } : { line: MoonIcon, action: "moon" };
  if (def.id === "toggle-edit-mode") return note && (s.noteEditMode[note.path] ?? false) ? { line: EyeIcon, action: "read" } : { line: PencilIcon, action: "edit" };
  if (def.id === "sync-pause" && s.sync?.folder?.state === "paused") return { line: PlayIcon, action: "sync-resume" };
  return { line: def.icon, action: def.rich ?? (def.id as Action) };
}

/** Run a command if it applies right now. Returns whether it ran. */
export function runCommand(id: CommandId): boolean {
  if (!isAvailable(id)) return false;
  const { s, note, pdfPath, folder, createIn, group } = commandContext();
  switch (id) {
    case "new-note":
      void s.createNote(createIn);
      break;
    case "new-folder":
      s.openCreateFolder(createIn);
      break;
    case "new-board":
      void s.createBoard(createIn);
      break;
    case "save-web-page":
      void s.askWebPage(createIn);
      break;
    case "duplicate-note":
      if (note) void s.duplicateNote(note.path);
      break;
    case "pdf-to-note":
      if (pdfPath) void createNoteFromPdf(pdfPath);
      break;
    case "add-property":
      if (note) {
        if (s.propertiesCollapsed[note.path]) s.toggleProperties(note.path);
        s.setAddPropertyPath(note.path);
      }
      break;
    case "rename-file":
      if (pdfPath) s.openRename(pdfPath);
      else if (note) s.openRename(note.path);
      else if (folder) s.openRename(folder, true);
      break;
    case "delete":
      if (pdfPath) s.openDelete(pdfPath, baseName(pdfPath));
      else if (note) s.openDelete(note.path, note.title);
      else if (folder) s.openDelete(folder, baseName(folder), true);
      break;
    case "toggle-toc":
      if (note) s.toggleToc(note.path);
      break;
    case "toggle-references":
      if (note) s.toggleReferences(note.path);
      break;
    case "toggle-edit-mode":
      if (note) s.setNoteEditMode(note.path, !(s.noteEditMode[note.path] ?? false));
      break;
    case "toggle-raw-mode":
      if (note) {
        // The editor converts between rich text and source, so it does the toggling.
        const detail = { path: note.path, handled: false };
        window.dispatchEvent(new CustomEvent("glade:toggle-raw", { detail }));
        if (!detail.handled) s.toggleRawMode(note.path);
      }
      break;
    case "toggle-sidebar":
      s.toggleSidebarCollapsed();
      break;
    case "toggle-assistant":
      useAssistant.getState().toggle();
      break;
    case "new-tab":
      s.newTab();
      break;
    case "close-tab":
      s.closeTab(s.tabsState.focused, activeTab(s.tabsState).id || group.activeId);
      break;
    case "reopen-closed-tab":
      s.reopenClosedTab();
      break;
    case "go-back":
      s.goBack();
      break;
    case "go-forward":
      s.goForward();
      break;
    case "show-shortcuts":
      openShortcuts();
      break;
    case "show-welcome":
      s.setOnboarded(false);
      s.showHome();
      break;
    case "split-right":
      s.splitActive();
      break;
    case "toggle-home":
      if (s.homeOpen) s.hideHome();
      else s.showHome();
      break;
    case "open-recent":
      s.openSwitcher();
      break;
    case "open-folder":
      void s.pickFolder();
      break;
    case "open-file":
      void s.pickFile();
      break;
    case "folder-overview":
      s.hideHome();
      s.openFolderTab(null);
      break;
    case "open-graph":
      s.openGraph();
      break;
    case "open-calendar":
      s.openCalendar();
      break;
    case "daily-note":
      void s.openDaily();
      break;
    case "previous-daily-note":
      void s.openNearestDaily("previous");
      break;
    case "next-daily-note":
      void s.openNearestDaily("next");
      break;
    case "open-settings":
      openSettings();
      break;
    case "sync-now":
      void s.syncNow();
      break;
    case "sync-pause":
      void s.pauseSync(s.sync?.folder?.state !== "paused");
      break;
    case "sync-settings":
      openSyncSettings();
      break;
    case "change-theme":
      paletteControls.openThemes();
      break;
    case "open-mode-picker":
    case "change-mode":
      paletteControls.openModes();
      break;
    case "toggle-appearance":
      s.toggleAppearance();
      break;
    default: {
      const jump = tabJumpTarget(id as GlobalCommand);
      if (jump !== null) {
        const tab = jump === "last" ? group.tabs[group.tabs.length - 1] : group.tabs[jump - 1];
        if (tab) s.activateTab(s.tabsState.focused, tab.id);
      }
    }
  }
  return true;
}

/** The name of the folder new notes, boards and folders go in. */
function createsIn(): string {
  const { s, createIn } = commandContext();
  return baseName(createIn ?? s.target?.path ?? "");
}

/** The command whose shortcut an action's row shows. */
const shortcutOf = (id: CommandId) => (id === "change-mode" ? "open-mode-picker" : id) as GlobalCommand;

/** A command as a menu shows it: named for what it will do now, and whether it can. */
export function menuCommand(id: CommandId) {
  const def = COMMAND_GROUPS.flatMap((g) => g.items).find((i) => i.id === id);
  return {
    label: def ? liveLabel(def) : "",
    enabled: isAvailable(id),
    /** False for what this build doesn't have at all. */
    offered: id !== "toggle-assistant" || AI_ENABLED,
    shortcut: shortcutOf(id),
  };
}

/** Set by the mounted palette, so commands can open it in a given mode. */
const paletteControls = { open: () => {}, openThemes: () => {}, openModes: () => {} };

/** Open the palette on its commands and files. */
export const openCommandPalette = () => paletteControls.open();

/** Open the palette on its theme or mode list (for menus elsewhere in the app). */
export const openThemePicker = () => paletteControls.openThemes();
export const openModePicker = () => paletteControls.openModes();

const MODE_OPTIONS: { id: ThemeMode; label: string; icon: Icon; rich: Action }[] = [
  { id: "light", label: "Light", icon: SunIcon, rich: "sun" },
  { id: "dark", label: "Dark", icon: MoonIcon, rich: "moon" },
  { id: "system", label: "System", icon: MonitorIcon, rich: "monitor" },
];

/** A picker row: its cmdk value, and the label it shows and is searched by. */
type PickerEntry = { value: string; label: string };

const THEME_ENTRIES: PickerEntry[] = themes.map((t) => ({ value: `theme:${t.id}`, label: t.label }));
const MODE_ENTRIES: PickerEntry[] = MODE_OPTIONS.map((m) => ({ value: `mode:${m.id}`, label: m.label }));

/** Entries whose shown label matches the query, best first. Never the hidden `theme:` value, which every row shares. */
function rankEntries(entries: PickerEntry[], search: string): PickerEntry[] {
  const q = search.trim();
  if (!q) return entries;
  return entries
    .map((entry) => ({ entry, score: defaultFilter(entry.label, q) }))
    .filter((scored) => scored.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((scored) => scored.entry);
}

const pickerEntries = (mode: PaletteMode) => (mode === "themes" ? THEME_ENTRIES : MODE_ENTRIES);

/** Another dialog (rename, delete, ...) owns the keyboard while it is open. */
function otherModalOpen(): boolean {
  return !!document.querySelector(
    '[data-slot="dialog-content"][data-state="open"]:not([data-command-palette]), [data-slot="alert-dialog-content"][data-state="open"]',
  );
}

type NoteRow = NoteSearchResult & { recent?: boolean };

const MAX_RECENT_ROWS = 8;

const FILE_KINDS: Record<FileType, { label: string; plural: string }> = {
  note: { label: "Note", plural: "Notes" },
  board: { label: "Board", plural: "Boards" },
  pdf: { label: "PDF", plural: "PDFs" },
};

/** What kind of file this is. A loaded copy knows better than the last folder scan. */
function fileType(file: NoteSearchResult): FileType {
  if (isPdfPath(file.path)) return "pdf";
  const loaded = useStore.getState().noteCache[file.path];
  return (loaded ? isBoardNote(loaded) : file.board) ? "board" : "note";
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PaletteMode>("search");
  const [query, setQuery] = useState("");
  const [selectedCommand, setSelectedCommand] = useState("");
  const [selectedTheme, setSelectedTheme] = useState("");
  // Delete asks again inline: the row turns into its own confirmation.
  const [confirmDelete, setConfirmDelete] = useState<"click" | "key" | null>(null);
  const pointerSelect = useRef(false);
  /** Arrow keys are moving the highlight, so a parked pointer must not steal it. */
  const [keyboardNav, setKeyboardNav] = useState(false);
  const [, setNavRender] = useState(0);
  /**
   * cmdk's rows read the pointer-selection setting one render late (it lands in a layout
   * effect of the parent), so flip it in its own render and follow with a second one.
   */
  function setNav(next: boolean) {
    flushSync(() => setKeyboardNav(next));
    setNavRender((n) => n + 1);
  }
  /** The command that closed the palette put the keyboard somewhere itself. */
  const keepFocus = useRef(false);
  // Re-render on store changes so labels and availability stay current.
  useStore(useShallow((s) => [s.target, s.homeOpen, s.theme, s.mode, s.activeNote, s.noteCache, s.currentFolder, s.sidebarCollapsed, s.resolvedMode, s.tabsState, s.tocOpen, s.referencesOpen, s.isRawMode, s.propertiesCollapsed, s.noteEditMode, !!s.sync, !!s.sync?.folder, s.daily]));

  const entries = useStore((s) => s.entries);
  const showPdfs = useStore((s) => s.showPdfs);
  const recentPaths = useStore((s) => s.recentPaths);
  // The file already on screen is not worth offering; under Home it is.
  const shownPath = useStore((s) => (s.homeOpen ? null : activeTab(s.tabsState).path));
  // Files opened from outside Glade, which this folder's own list may not have.
  const recentFiles = useStore((s) => s.home?.recent_files);
  const rootPath = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const searchResults = useStore((s) => s.searchResults);
  const searchNotes = useStore((s) => s.searchNotes);
  const filesVersion = useStore((s) => s.filesVersion);
  const clearSearch = useStore((s) => s.clearSearch);
  const openNote = useStore((s) => s.openNote);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setMode("search");
      setQuery("");
      setSelectedCommand("");
      setSelectedTheme("");
      setConfirmDelete(null);
      setKeyboardNav(false);
      clearSearch();
      // Drop any theme preview: show what is actually chosen.
      const st = useStore.getState();
      applyToDOM(st.theme, resolveMode(st.mode));
    }
  }

  function currentName(): string {
    const { note, folder, pdfPath } = commandContext();
    if (pdfPath) return baseName(pdfPath);
    return note ? note.title : folder ? baseName(folder) : "";
  }

  function deleteNow() {
    const { note, s, folder, pdfPath } = commandContext();
    const path = pdfPath ?? note?.path ?? folder;
    if (!path) return;
    const name = currentName();
    handleOpenChange(false);
    void s.deleteEntry(path);
    toast(`Moved “${name}” to the trash`);
  }

  /** Start a note from the empty search state, in the same place "New note" would. */
  function createNoteHere() {
    const { s, createIn } = commandContext();
    keepFocus.current = true;
    handleOpenChange(false);
    void s.createNote(createIn);
  }

  /** Run an action from its row or its shortcut. Deleting asks once more, in the row itself. */
  function pick(id: CommandId, by: "click" | "key") {
    if (id === "change-theme") return openThemes();
    if (id === "change-mode") return openModes();
    if (id === "delete") {
      if (confirmDelete) return deleteNow();
      setSelectedCommand("Delete");
      setConfirmDelete(by);
      return;
    }
    keepFocus.current = id === "new-note" || id === "rename-file" || id === "daily-note";
    handleOpenChange(false);
    runCommand(id);
  }
  const pickRef = useRef(pick);
  pickRef.current = pick;

  paletteControls.open = () => setOpen(true);

  function openThemes() {
    const st = useStore.getState();
    setQuery("");
    setSelectedTheme(`theme:${st.theme}`);
    setMode("themes");
    setOpen(true);
  }
  paletteControls.openThemes = openThemes;

  function openModes() {
    const st = useStore.getState();
    setQuery("");
    setSelectedTheme(`mode:${st.mode}`);
    setMode("modes");
    setOpen(true);
  }
  paletteControls.openModes = openModes;

  /** Show the highlighted theme or mode on the whole app without saving it. */
  function previewTheme(value: string) {
    const st = useStore.getState();
    const [kind, id] = value.split(":");
    if (kind === "theme") applyToDOM(id as ThemeId, resolveMode(st.mode));
    else if (kind === "mode") applyToDOM(st.theme, resolveMode(id as ThemeMode));
  }

  function commitTheme(value: string) {
    const [kind, id] = value.split(":");
    const st = useStore.getState();
    if (kind === "theme") st.setTheme(id as ThemeId);
    else if (kind === "mode") st.setMode(id as ThemeMode);
    handleOpenChange(false);
  }

  // Global shortcuts: one listener, driven by the registry.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (!open && otherModalOpen()) return;
      const match = KEYBINDINGS.find((kb) => matchesShortcut(event, kb));
      if (!match) return;
      if (match.command === "toggle-command-palette") {
        event.preventDefault();
        if (open) handleOpenChange(false);
        else setOpen(true);
        return;
      }
      if (open) {
        // The rows show their shortcuts, so those work here too.
        const item = mode === "commands" && COMMAND_GROUPS.flatMap((g) => g.items).find((i) => shortcutOf(i.id) === match.command);
        if (!item || !isAvailable(item.id)) return;
        event.preventDefault();
        pickRef.current(item.id, "key");
        return;
      }
      // ⌘[ and ⌘] also indent in a code editor, which has taken the key by now. Only those
      // two: Alt+arrows move the cursor there, but still go back and forward.
      if (event.defaultPrevented && (match.code === "BracketLeft" || match.code === "BracketRight")) return;
      if (runCommand(match.command)) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  // Full-text search for longer queries.
  useEffect(() => {
    if (!open || mode !== "search") return;
    const q = parseTagQuery(parseTypeQuery(query).rest).rest;
    const timer = setTimeout(() => (q.length >= 3 ? searchNotes(q) : clearSearch()), 120);
    return () => clearTimeout(timer);
  }, [open, mode, query, searchNotes, clearSearch, filesVersion]);

  const typeQuery = useMemo(() => parseTypeQuery(query), [query]);
  const tagQuery = useMemo(() => parseTagQuery(typeQuery.rest), [typeQuery]);
  const allTags = useStore((s) => s.tags);

  // While a tag is being typed after `tag:`, offer the matching tags, most used first.
  const tagSuggestions = useMemo(() => {
    if (mode !== "search" || tagQuery.partial === null) return [];
    const p = tagQuery.partial.toLowerCase();
    const used = new Set(tagQuery.tags.map((t) => t.toLowerCase()));
    return allTags
      .filter((t) => !used.has(t.name.toLowerCase()) && t.name.toLowerCase().includes(p))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(p)) - Number(a.name.toLowerCase().startsWith(p)) || b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 8);
  }, [mode, tagQuery, allTags]);

  function pickTag(name: string) {
    const start = query.toLowerCase().lastIndexOf("tag:");
    setQuery(query.slice(0, Math.max(start, 0)) + tagToken(name));
  }

  const allNotes = useMemo(() => (entries ? flattenNotes(entries) : []), [entries]);

  // The same for the types, while one is being typed after `type:`.
  const typeSuggestions = useMemo(() => {
    const p = typeQuery.partial;
    if (mode !== "search" || p === null) return [];
    return FILE_TYPES
      .filter((type) => type.startsWith(p))
      .map((type) => ({ type, count: allNotes.filter((n) => fileType(n) === type).length }));
  }, [mode, typeQuery, allNotes]);

  function pickType(type: FileType) {
    setQuery(`${query.slice(0, query.toLowerCase().lastIndexOf("type:"))}type:${type} `);
  }

  const noteRows: NoteRow[] = useMemo(() => {
    const { types } = typeQuery;
    const q = tagQuery.rest;
    // Hidden PDFs are left out, recents included, unless `type:pdf` asks for them.
    const listed = types ? allNotes : allNotes.filter((n) => isListed(n.path, showPdfs));
    if (!q && !isTagQuery(tagQuery) && !types) {
      // Recent files from this folder first, then the rest.
      const prefix = rootPath ? `${rootPath.replace(/\/$/, "")}/` : null;
      const fromOutside = (recentFiles ?? [])
        .filter((f) => prefix && f.path.startsWith(prefix))
        .map((f) => f.path.slice(prefix!.length));
      const byPath = new Map(listed.map((n) => [n.path, n]));
      const recent = [...new Set([...recentPaths, ...fromOutside])]
        .filter((p) => p !== shownPath)
        .flatMap((p) => (byPath.has(p) ? [{ ...byPath.get(p)!, recent: true }] : []))
        .slice(0, MAX_RECENT_ROWS);
      const seen = new Set(recent.map((n) => n.path));
      return [...recent, ...listed.filter((n) => !seen.has(n.path))].slice(0, 50);
    }
    const byPath = new Map(listed.map((n) => [n.path, n]));
    const passes = (n: NoteSearchResult) => matchesTagQuery(n.tags, tagQuery) && (!types || types.includes(fileType(n)));
    // Nothing is searched for once the text is gone, but the last results may still be here.
    const inText = q ? searchResults.map((n) => ({ ...byPath.get(n.path), id: n.id, title: n.title, path: n.path, tags: n.tags, preview: n.preview })).filter(passes) : [];
    return rankFiles<NoteRow>(listed.filter(passes), inText, q, recentPaths).slice(0, 50);
  }, [typeQuery, tagQuery, allNotes, showPdfs, recentPaths, shownPath, recentFiles, rootPath, searchResults]);
  const recentRows = noteRows.filter((n) => n.recent);
  const otherRows = noteRows.filter((n) => !n.recent);
  const rowGroups = [
    { heading: "Recent", rows: recentRows },
    { heading: query.trim() ? "Results" : recentRows.length > 0 ? "Other files" : "Files", rows: otherRows },
  ].filter((g) => g.rows.length > 0);

  const { note: commandNote, pdfPath: commandPdf } = commandContext();
  const availableGroups = COMMAND_GROUPS.map((g) => ({
    ...g,
    heading: g.heading !== CURRENT ? g.heading : commandPdf ? "Current file" : commandNote ? CURRENT : "Current folder",
    current: g.heading === CURRENT,
    items: g.items.filter((i) => isAvailable(i.id)),
  })).filter((g) => g.items.length > 0);

  /**
   * Actions that match the query, best first, grouped. The palette filters and ranks
   * these itself: cmdk only syncs a controlled input's text in an effect and re-selects in a
   * follow-up render, so the frame after a keystroke would show a stale or empty highlight.
   */
  function rankedGroups(search: string) {
    const q = search.trim();
    if (!q) return availableGroups
      .map((group) => ({ ...group, items: group.items.filter((item) => !item.searchOnly) }))
      .filter((group) => group.items.length > 0);
    return availableGroups
      .map((group) => {
        const scored = group.items
          // Only what the row shows: "Toggle sidebar" reads "Hide sidebar", so "t" must not find it first.
          .map((item) => ({ item, score: defaultFilter(liveLabel(item), q) }))
          .filter((entry) => entry.score > 0)
          .sort((a, b) => b.score - a.score);
        return { ...group, items: scored.map((entry) => entry.item), best: scored[0]?.score ?? 0 };
      })
      .filter((group) => group.items.length > 0)
      .sort((a, b) => b.best - a.best);
  }

  /** The row that asks before deleting stays in sight: its shortcut also works while a search leaves it out. */
  function withDeleteRow(groups: typeof availableGroups) {
    if (!confirmDelete || groups.some((g) => g.items.some((i) => i.id === "delete"))) return groups;
    const asking = availableGroups.filter((g) => g.current).map((g) => ({ ...g, items: g.items.filter((i) => i.id === "delete") }));
    return [...asking, ...groups];
  }

  const visibleGroups = mode === "commands" ? withDeleteRow(rankedGroups(query)) : availableGroups;

  function firstCommand(search: string): string {
    return rankedGroups(search)[0]?.items[0]?.label ?? "";
  }

  function changeMode(next: PaletteMode) {
    if (isPicker(mode)) {
      const st = useStore.getState();
      applyToDOM(st.theme, resolveMode(st.mode));
    }
    setSelectedCommand(next === "commands" ? firstCommand(query) : "");
    setMode(next);
  }

  function openNoteFrom(path: string, how: "active" | "tab" | "side") {
    handleOpenChange(false);
    void openNote(path, how);
  }

  function selectedNotePath(root: Element | null): string | null {
    return root?.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute("data-path") ?? null;
  }

  const modKey = isMac() ? "⌘" : "Ctrl";
  const emptySearch = mode === "search" && !query.trim() && noteRows.length === 0 && tagSuggestions.length === 0 && typeSuggestions.length === 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-command-palette
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (!keepFocus.current) return;
          keepFocus.current = false;
          event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          // Esc first cancels a pending delete, then closes.
          if (confirmDelete) {
            event.preventDefault();
            setConfirmDelete(null);
          }
        }}
        className="top-[13vh] w-[min(44rem,calc(100%-2rem))] max-w-none translate-y-0 gap-0 overflow-hidden p-0 data-[state=closed]:animate-none data-[state=open]:animate-none"
      >
        <DialogTitle className="sr-only">{mode === "search" ? "Search files" : mode === "themes" ? "Theme" : mode === "modes" ? "Mode" : "Actions"}</DialogTitle>
        <DialogDescription className="sr-only">
          {mode === "search" ? "Search files in this folder." : mode === "themes" ? "Pick a theme. Moving through the list previews it." : mode === "modes" ? "Pick light, dark or system. Moving through the list previews it." : "Search app actions."}
        </DialogDescription>
        <CommandPrimitive
          key={mode}
          value={mode === "commands" ? selectedCommand : isPicker(mode) ? selectedTheme : undefined}
          shouldFilter={false}
          loop
          // While arrow keys drive the list it scrolls under a parked pointer, and the
          // pointer-moves that causes would pull the highlight onto the row beneath it.
          disablePointerSelection={keyboardNav}
          onPointerMove={(event) => {
            if (keyboardNav && (event.movementX || event.movementY)) setNav(false);
          }}
          className="min-w-0 flex flex-col"
          onKeyDown={(event) => {
            if (!keyboardNav && (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Home" || event.key === "End")) {
              setNav(true);
            }
            if (event.key === "Enter" && event.target instanceof HTMLInputElement && emptySearch) {
              event.preventDefault();
              createNoteHere();
              return;
            }
            if (event.key === "Tab") {
              event.preventDefault();
              changeMode(mode === "search" ? "commands" : "search");
              return;
            }
            if (event.key === "Backspace" && mode !== "search" && query.length === 0) {
              event.preventDefault();
              changeMode(isPicker(mode) ? "commands" : "search");
            }
          }}
          onValueChange={(value) => {
            if (isPicker(mode)) {
              setSelectedTheme(value);
              previewTheme(value);
              return;
            }
            if (mode !== "commands") return;
            if (value !== "Delete") setConfirmDelete(null);
            setSelectedCommand(value);
          }}
        >
          <div className="flex h-14 items-center gap-2.5 border-b border-border/50 px-4">
            {mode !== "search" ? (
              <span
                aria-label={isPicker(mode) ? "Picker. Press Backspace with an empty query to go back to actions." : "Actions mode. Press Backspace with an empty query to search files."}
                className="inline-flex h-7 shrink-0 items-center rounded-md border border-border/70 bg-muted/70 px-2.5 text-[13px] font-medium text-foreground"
              >
                {mode === "themes" ? "Theme" : mode === "modes" ? "Mode" : "Actions"}
              </span>
            ) : (
              <SearchIcon aria-hidden className="size-[18px] shrink-0 text-muted-foreground" />
            )}
            <CommandPrimitive.Input
              autoFocus
              value={query}
              maxLength={200}
              onValueChange={(value) => {
                setQuery(value);
                setConfirmDelete(null);
                // Same render as the new list, so the highlight never lags the ranking.
                if (mode === "commands") setSelectedCommand(firstCommand(value));
                if (isPicker(mode)) {
                  const first = rankEntries(pickerEntries(mode), value)[0]?.value ?? "";
                  setSelectedTheme(first);
                  // Preview with the highlight, not a tick after it.
                  if (first) previewTheme(first);
                }
              }}
              placeholder={mode === "search" ? "Search files, or filter with tag: and type:" : mode === "themes" ? "Pick a theme" : mode === "modes" ? "Light, dark or system" : "Search actions"}
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
              onKeyDown={(event) => {
                if (mode !== "search" || event.key !== "Enter") return;
                const how = event.altKey ? "side" : event.metaKey || event.ctrlKey ? "tab" : null;
                if (!how) return;
                const path = selectedNotePath(event.currentTarget.closest("[cmdk-root]"));
                if (!path) return;
                event.preventDefault();
                event.stopPropagation();
                openNoteFrom(path, how);
              }}
            />
            <Kbd>Esc</Kbd>
          </div>

          <CommandPrimitive.List className="max-h-[min(30rem,58vh)] scroll-py-20 overflow-y-auto overscroll-contain p-2 [&::-webkit-scrollbar]:hidden">
            {mode === "search" ? (
              noteRows.length === 0 && tagSuggestions.length === 0 && typeSuggestions.length === 0 ? (
                query.trim() ? (
                  <p className="px-3 py-10 text-center text-[14px] text-muted-foreground">No files match.</p>
                ) : (
                  <div className="flex flex-col items-center gap-3 px-3 py-10 text-center">
                    <p className="text-[14px] text-muted-foreground">No files in this folder yet.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-[13px]"
                      onClick={createNoteHere}
                    >
                      <FilePlusIcon className="size-4" /> New note
                    </Button>
                  </div>
                )
              ) : (
                <>
                {typeSuggestions.length > 0 ? (
                  <CommandPrimitive.Group heading="Types" className={groupClass}>
                    {typeSuggestions.map(({ type, count }) => {
                      const { plural } = FILE_KINDS[type];
                      return (
                        <CommandPrimitive.Item
                          key={type}
                          value={`type:${type}`}
                          onSelect={() => pickType(type)}
                          className={itemClass}
                        >
                          <KindIcon kind={type} className={itemIconClass} />
                          <span className="min-w-0 flex-1 truncate">{plural}</span>
                          <span className="ml-auto shrink-0 text-[13px] text-muted-foreground/75">{count}</span>
                        </CommandPrimitive.Item>
                      );
                    })}
                  </CommandPrimitive.Group>
                ) : null}
                {tagSuggestions.length > 0 ? (
                  <CommandPrimitive.Group heading="Tags" className={groupClass}>
                    {tagSuggestions.map((tag) => (
                      <CommandPrimitive.Item
                        key={tag.name}
                        value={`tag:${tag.name}`}
                        onSelect={() => pickTag(tag.name)}
                        className={itemClass}
                      >
                        <KindIcon kind="tag" className={itemIconClass} />
                        <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                        <span className="ml-auto shrink-0 text-[13px] text-muted-foreground/75">{tag.count}</span>
                      </CommandPrimitive.Item>
                    ))}
                  </CommandPrimitive.Group>
                ) : null}
                {rowGroups.map((group, index) => (
                <div key={group.heading}>
                  {index > 0 ? <CommandPrimitive.Separator className={separatorClass} /> : null}
                  <CommandPrimitive.Group heading={group.heading} className={groupClass}>
                    {group.rows.map((note) => {
                      const folder = note.path.includes("/") ? note.path.split("/").slice(0, -1).join("/") : "";
                      const kind = fileType(note);
                      return (
                        <CommandPrimitive.Item
                          key={note.path}
                          value={note.path}
                          data-path={note.path}
                          onSelect={() => openNoteFrom(note.path, "active")}
                          className={itemClass}
                        >
                          <KindIcon kind={kind} label={FILE_KINDS[kind].label} className={itemIconClass} />
                          {/* One line, like the actions: the text it matched takes what room the title leaves. */}
                          <span className="min-w-0 truncate">
                            <HighlightedText text={note.title} query={searchTerms(tagQuery.rest).join(" ")} />
                          </span>
                          {tagQuery.rest && note.preview ? (
                            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
                              <HighlightedText text={note.preview} query={tagQuery.rest} />
                            </span>
                          ) : null}
                          {folder ? (
                            <span className="ml-auto max-w-48 shrink-0 truncate text-right text-[13px] text-muted-foreground/75">{folder}</span>
                          ) : null}
                        </CommandPrimitive.Item>
                      );
                    })}
                  </CommandPrimitive.Group>
                </div>
                ))}
                </>
              )
            ) : mode === "modes" ? (
              <ModeList entries={rankEntries(MODE_ENTRIES, query)} currentMode={useStore.getState().mode} onSelect={commitTheme} />
            ) : mode === "themes" ? (
              <ThemeList
                entries={rankEntries(THEME_ENTRIES, query)}
                current={useStore.getState().theme}
                currentMode={useStore.getState().mode}
                onSelect={commitTheme}
              />
            ) : (
              <>
                {visibleGroups.length === 0 ? (
                  <p className="py-10 text-center text-[14px] text-muted-foreground">No actions found.</p>
                ) : null}
                {visibleGroups.map((group, index) => (
                  <div key={group.heading}>
                    {index > 0 ? <CommandPrimitive.Separator className={separatorClass} /> : null}
                    <CommandPrimitive.Group
                      heading={group.current ? (
                        <span className="flex min-w-0 items-center justify-between gap-4">
                          <span className="shrink-0">{group.heading}</span>
                          <span className="min-w-0 truncate text-right font-normal text-muted-foreground/70">{currentName()}</span>
                        </span>
                      ) : group.heading === CREATE ? (
                        <span className="block truncate">{CREATE} <span className="font-normal text-muted-foreground/70">in {createsIn()}</span></span>
                      ) : group.heading}
                      className={groupClass}
                    >
                      {group.items.map((item) => {
                        const binding = bindingFor(shortcutOf(item.id));
                        return (
                          <CommandPrimitive.Item
                            key={item.id}
                            value={item.label}
                            onPointerDown={() => { pointerSelect.current = true; }}
                            onSelect={() => {
                              const byPointer = pointerSelect.current;
                              pointerSelect.current = false;
                              pick(item.id, byPointer ? "click" : "key");
                            }}
                            className={cn(
                              itemClass,
                              // Only red once it is about to happen; until then the bin says enough.
                              item.id === "delete" && confirmDelete && "bg-destructive/10 text-destructive data-[selected=true]:bg-destructive/15 data-[selected=true]:text-destructive",
                            )}
                          >
                            <ActionIcon {...liveIcon(item)} className={item.id === "delete" ? "size-[18px] shrink-0 text-destructive" : itemIconClass} />
                            <span className="truncate">
                              {item.id === "delete" && confirmDelete
                                ? `${confirmDelete === "click" ? "Click" : `Press Enter or ${formatShortcut(bindingFor("delete")!)}`} again to move “${currentName()}” to the trash`
                                : liveLabel(item)}
                            </span>
                            {binding && !(item.id === "delete" && confirmDelete) ? <KbdGroup keys={shortcutKeys(binding)} className="ml-auto" /> : null}
                          </CommandPrimitive.Item>
                        );
                      })}
                    </CommandPrimitive.Group>
                  </div>
                ))}
              </>
            )}
          </CommandPrimitive.List>
        </CommandPrimitive>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/50 px-4 py-2.5 text-xs leading-5 text-muted-foreground">
          {mode === "search" ? (
            <span className="inline-flex items-center gap-1">
              <Kbd>Tab</Kbd>
              <span>for actions</span>
            </span>
          ) : isPicker(mode) ? (
            <span className="inline-flex items-center gap-1">
              <Kbd aria-label="Backspace">
                <DeleteKeyIcon aria-hidden />
              </Kbd>
              <span>back to actions</span>
              <Kbd className="ml-2">Esc</Kbd>
              <span>to cancel</span>
            </span>
          ) : query.length === 0 ? (
            <span className="inline-flex items-center gap-1">
              <Kbd>Tab</Kbd>
              <span>or</span>
              <Kbd aria-label="Backspace">
                <DeleteKeyIcon aria-hidden />
              </Kbd>
              <span>to search</span>
            </span>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <Kbd aria-label="Up arrow">
                <ArrowUpIcon aria-hidden />
              </Kbd>
              <Kbd aria-label="Down arrow">
                <ArrowDownIcon aria-hidden />
              </Kbd>
              <span>to navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd aria-label="Enter">
                <CornerDownLeftIcon aria-hidden />
              </Kbd>
              <span>to select</span>
            </span>
            {mode === "search" ? (
              <span className="inline-flex items-center gap-1">
                <Kbd>{modKey}</Kbd>
                <Kbd aria-label="Enter">
                  <CornerDownLeftIcon aria-hidden />
                </Kbd>
                <span>for new tab</span>
              </span>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Themes, then modes. Highlighting one previews it; Enter keeps it. */
function ThemeList({ entries, current, currentMode, onSelect }: { entries: PickerEntry[]; current: ThemeId; currentMode: ThemeMode; onSelect: (value: string) => void }) {
  const resolved = resolveMode(currentMode);
  const shown = entries.flatMap((entry) => themes.filter((t) => `theme:${t.id}` === entry.value));
  if (shown.length === 0) return <p className="py-10 text-center text-[14px] text-muted-foreground">No themes found.</p>;
  return (
    <CommandPrimitive.Group heading="Theme" className={groupClass}>
      {shown.map((t) => (
        <CommandPrimitive.Item key={t.id} value={`theme:${t.id}`} onSelect={onSelect} className={itemClass}>
          <ThemeSwatch theme={t.id} mode={resolved} className="size-[18px]" />
          <span className="truncate">{t.label}</span>
          {t.id === current ? <CheckIcon className="ml-auto size-4 text-muted-foreground" /> : null}
        </CommandPrimitive.Item>
      ))}
    </CommandPrimitive.Group>
  );
}

/** Light, dark or system. Highlighting one previews it; Enter keeps it. */
function ModeList({ entries, currentMode, onSelect }: { entries: PickerEntry[]; currentMode: ThemeMode; onSelect: (value: string) => void }) {
  const shown = entries.flatMap((entry) => MODE_OPTIONS.filter((m) => `mode:${m.id}` === entry.value));
  if (shown.length === 0) return <p className="py-10 text-center text-[14px] text-muted-foreground">No modes found.</p>;
  return (
    <CommandPrimitive.Group heading="Mode" className={groupClass}>
      {shown.map((m) => (
        <CommandPrimitive.Item key={m.id} value={`mode:${m.id}`} onSelect={onSelect} className={itemClass}>
          <ActionIcon action={m.rich} line={m.icon} className={itemIconClass} />
          <span className="truncate">{m.label}</span>
          {m.id === currentMode ? <CheckIcon className="ml-auto size-4 text-muted-foreground" /> : null}
        </CommandPrimitive.Item>
      ))}
    </CommandPrimitive.Group>
  );
}

const groupClass =
  "text-foreground [&_[cmdk-group-heading]]:truncate [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground";

const separatorClass = "mx-2 my-1.5 h-px bg-border/60";

const itemIconClass = "size-[18px] shrink-0 text-muted-foreground [[data-selected=true]_&]:text-foreground";

const itemClass =
  // transition-none: rows are role="option", which globally fades its background; a fading
  // row scrolling away from the held highlight reads as a smear.
  "relative flex min-h-10 cursor-default items-center gap-3 rounded-lg px-3 py-2 text-[14px] text-foreground outline-hidden select-none transition-none data-[selected=true]:bg-foreground/[0.08] [&_svg]:pointer-events-none";
