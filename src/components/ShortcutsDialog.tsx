import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Search as SearchIcon, X as XIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { KbdGroup } from "@/components/ui/kbd";
import { FIND_SHORTCUTS, KEYBINDINGS, formatShortcut, isMac, shortcutKeys, type GlobalCommand, type Shortcut, type TabDigit } from "@/lib/keybindings";
import { AI_ENABLED } from "@/lib/features";

// Open state lives outside React so the palette and the shortcut can open it.
let isOpen = false;
const listeners = new Set<() => void>();
function setOpen(next: boolean) {
  if (isOpen === next) return;
  isOpen = next;
  listeners.forEach((l) => l());
}
export const openShortcuts = () => setOpen(true);

type ListedCommand = Exclude<GlobalCommand, `go-to-tab-${TabDigit}`>;

/** Every registry command has a row here, so a new shortcut can't go unlisted. */
const LABELS: Record<ListedCommand, string> = {
  "toggle-command-palette": "Command palette",
  "show-shortcuts": "Keyboard shortcuts",
  "open-settings": "Settings",
  "open-mode-picker": "Light, dark or system",
  "new-note": "New note",
  "new-folder": "New folder",
  "daily-note": "Today's daily note",
  "rename-file": "Rename file or folder",
  delete: "Delete note or folder",
  "toggle-edit-mode": "Switch between reading and editing",
  "toggle-raw-mode": "Show raw markdown",
  "toggle-toc": "Table of contents",
  "toggle-sidebar": "Show or hide the sidebar",
  "toggle-assistant": "Show or hide the AI assistant",
  "toggle-home": "Go to Home",
  "open-recent": "Show recent folders and files",
  "open-folder": "Open folder",
  "open-file": "Open a file",
  "new-tab": "New tab",
  "close-tab": "Close tab",
  "reopen-closed-tab": "Reopen closed tab",
  "go-back": "Back",
  "go-forward": "Forward",
  "open-graph": "Open graph",
  "open-calendar": "Open calendar",
  "split-right": "Split right",
};

type Row = { label: string; shortcuts: Shortcut[]; keys?: string[][] };

const GROUPS: { heading: string; rows: (ListedCommand | Row)[] }[] = [
  { heading: "General", rows: ["toggle-command-palette", "show-shortcuts", "open-settings", "open-mode-picker", ...(AI_ENABLED ? ["toggle-assistant" as const, { label: "Ask AI in the editor", shortcuts: [{ code: "KeyJ", mod: true }] }] : [])] },
  { heading: "Notes", rows: ["new-note", "new-folder", "daily-note", "rename-file", "delete", "toggle-edit-mode", "toggle-raw-mode", "toggle-toc"] },
  {
    heading: "Tabs and panes",
    rows: [
      "new-tab",
      "close-tab",
      "reopen-closed-tab",
      // Ctrl+1 to Ctrl+8 are tabs 1 to 8; one row stands for the lot.
      { label: "Go to tab 1 to 8", shortcuts: [], keys: [[isMac() ? "⌘" : "Ctrl", "1…8"]] },
      { label: "Go to the last tab", shortcuts: [{ code: "Digit9", mod: true }] },
      "split-right",
    ],
  },
  { heading: "Navigate", rows: ["go-back", "go-forward", "toggle-sidebar", "toggle-home", "open-graph", "open-calendar", "open-recent", "open-folder", "open-file"] },
  {
    heading: "Sidebar file tree",
    rows: [
      { label: "Open in the current tab", shortcuts: [], keys: [["Click"]] },
      { label: "Open in a new tab", shortcuts: [], keys: [[isMac() ? "⌘" : "Ctrl", "Click"], ["Middle-click"]] },
      { label: "Open to the side", shortcuts: [], keys: [[isMac() ? "⌥" : "Alt", "Click"]] },
      { label: "Expand or collapse a folder", shortcuts: [], keys: [["Click"]] },
      { label: "Open a folder", shortcuts: [], keys: [["Double-click"]] },
    ],
  },
  {
    heading: "Editor",
    rows: [
      { label: "Save now", shortcuts: [{ code: "KeyS", mod: true }] },
      { label: "Find in note", shortcuts: [FIND_SHORTCUTS.find] },
      { label: "Find and replace", shortcuts: [FIND_SHORTCUTS.replace] },
    ],
  },
];

function bindingsOf(command: ListedCommand): Shortcut[] {
  // Show each distinct label once: `,` and the Comma key read the same.
  const seen = new Set<string>();
  return KEYBINDINGS.filter((kb) => kb.command === command).filter((kb) => {
    const label = formatShortcut(kb);
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
}

/** Words behind the platform's symbols, so searching "option" or "enter" finds them too. */
const KEY_ALIASES: Record<string, string> = {
  "⌘": "cmd command meta ctrl control",
  "⌥": "option alt",
  "⇧": "shift",
  "←": "left arrow",
  "→": "right arrow",
  "↑": "up arrow",
  "↓": "down arrow",
  "↵": "enter return",
};

function matches(label: string, keyGroups: string[][], query: string): boolean {
  if (!query) return true;
  const keys = keyGroups.map((group) => {
    const words = group.map((key) => `${key} ${KEY_ALIASES[key] ?? ""}`).join(" ");
    return `${group.join("+")} ${group.join(" ")} ${words}`;
  }).join(" ");
  return `${label} ${keys}`.toLowerCase().includes(query);
}

export function ShortcutsDialog() {
  const open = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => isOpen,
  );
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Each opening starts with the full list.
  useEffect(() => { if (!open) setQuery(""); }, [open]);

  const needle = query.trim().toLowerCase();
  const groups = GROUPS.map((group) => ({
    heading: group.heading,
    rows: group.rows.flatMap((row) => {
      const label = typeof row === "string" ? LABELS[row] : row.label;
      const shortcuts = typeof row === "string" ? bindingsOf(row) : row.shortcuts;
      const fixedKeys = typeof row === "string" ? undefined : row.keys;
      const keyGroups = fixedKeys ?? shortcuts.map(shortcutKeys);
      return matches(label, keyGroups, needle) ? [{ label, keyGroups }] : [];
    }),
  })).filter((group) => group.rows.length > 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        placement="center"
        className="flex max-h-[min(40rem,85vh)] w-[min(34rem,calc(100%-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          // Start typing straight away instead of on the close button.
          event.preventDefault();
          inputRef.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          // Escape clears a search first, then closes the dialog.
          if (query) {
            event.preventDefault();
            setQuery("");
            inputRef.current?.focus();
          }
        }}
      >
        <div className="shrink-0 border-b border-border/50 px-5 py-4">
          <DialogTitle className="text-[15px] font-medium">Keyboard shortcuts</DialogTitle>
          <DialogDescription className="sr-only">Every shortcut in Glade, grouped by what it does.</DialogDescription>
          <div className="relative mt-3">
            <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name or keys"
              aria-label="Search shortcuts"
              spellCheck={false}
              autoComplete="off"
              className="h-8 w-full rounded-md border border-border/70 bg-muted/40 pr-8 pl-8 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => { setQuery(""); inputRef.current?.focus(); }}
                className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 [&::-webkit-scrollbar]:hidden">
          {groups.length === 0 ? (
            <p className="py-10 text-center text-[14px] text-muted-foreground">No shortcuts found.</p>
          ) : groups.map((group) => (
            <section key={group.heading} aria-label={group.heading}>
              <h3 className="pt-4 pb-1.5 text-xs font-medium text-muted-foreground">{group.heading}</h3>
              <ul>
                {group.rows.map(({ label, keyGroups }) => (
                  <li key={label} className="flex min-h-9 items-center gap-4 py-1 text-[14px]">
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      {keyGroups.map((keys, i) => (
                        <span key={i} className="inline-flex items-center gap-2">
                          {i > 0 ? <span className="text-xs text-muted-foreground/70">or</span> : null}
                          <KbdGroup keys={keys} />
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
