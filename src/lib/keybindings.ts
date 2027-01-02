/**
 * One registry for the app's global shortcuts. The command palette dispatches
 * them and shows their labels, so a shortcut and its hint can never disagree.
 */

/** Ctrl+1..8 jump to that tab; Ctrl+9 jumps to the last one, as in Chrome. */
export const TAB_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
export type TabDigit = (typeof TAB_DIGITS)[number];

export type GlobalCommand =
  | "toggle-command-palette"
  | "show-shortcuts"
  | `go-to-tab-${TabDigit}`
  | "new-note"
  | "new-folder"
  | "daily-note"
  | "rename-file"
  | "delete"
  | "open-settings"
  | "open-mode-picker"
  | "toggle-sidebar"
  | "toggle-assistant"
  | "toggle-toc"
  | "toggle-edit-mode"
  | "toggle-raw-mode"
  | "new-tab"
  | "close-tab"
  | "reopen-closed-tab"
  | "go-back"
  | "go-forward"
  | "split-right"
  | "toggle-home"
  | "open-recent"
  | "open-folder"
  | "open-file"
  | "open-graph"
  | "open-calendar";

export interface Shortcut {
  /** Physical key (`KeyN`); preferred for letters so layouts don't matter. */
  code?: string;
  /** Logical key, for punctuation such as `,` or `\`. */
  key?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  /** Cmd on macOS, Ctrl elsewhere. */
  mod?: boolean;
}

export interface Keybinding extends Shortcut {
  command: GlobalCommand;
}

export const KEYBINDINGS: Keybinding[] = [
  { command: "toggle-command-palette", code: "KeyK", mod: true },
  { command: "toggle-command-palette", code: "KeyP", mod: true },
  // Ctrl+Shift+/ is Ctrl+? on a US keyboard.
  { command: "show-shortcuts", code: "Slash", mod: true, shiftKey: true },
  { command: "new-note", code: "KeyN", mod: true },
  { command: "new-folder", code: "KeyN", mod: true, shiftKey: true },
  { command: "daily-note", code: "KeyD", mod: true, shiftKey: true },
  { command: "rename-file", key: "F2" },
  { command: "delete", code: "KeyD", mod: true },
  { command: "open-settings", key: ",", mod: true },
  { command: "open-settings", code: "Comma", mod: true },
  { command: "open-mode-picker", code: "Comma", mod: true, shiftKey: true },
  // First entry is the one shown in hints.
  { command: "toggle-sidebar", code: "Slash", mod: true },
  { command: "toggle-sidebar", code: "KeyB", mod: true },
  { command: "toggle-assistant", code: "KeyJ", mod: true, shiftKey: true },
  { command: "toggle-toc", code: "KeyL", mod: true, shiftKey: true },
  { command: "toggle-edit-mode", code: "KeyE", mod: true },
  { command: "toggle-raw-mode", code: "KeyR", mod: true, shiftKey: true },
  { command: "new-tab", code: "KeyT", mod: true },
  { command: "close-tab", code: "KeyW", mod: true },
  { command: "reopen-closed-tab", code: "KeyT", mod: true, shiftKey: true },
  // As in browsers. Not Option+Arrow on macOS: that moves the cursor by word there.
  ...(isMac()
    ? [
        { command: "go-back", code: "BracketLeft", mod: true } as Keybinding,
        { command: "go-forward", code: "BracketRight", mod: true } as Keybinding,
      ]
    : [
        { command: "go-back", key: "ArrowLeft", altKey: true } as Keybinding,
        { command: "go-forward", key: "ArrowRight", altKey: true } as Keybinding,
      ]),
  ...TAB_DIGITS.map((d): Keybinding => ({ command: `go-to-tab-${d}`, code: `Digit${d}`, mod: true })),
  { command: "split-right", key: "\\", mod: true },
  // WebKitGTK reports Ctrl+\ as a control character, so match the physical key too.
  { command: "split-right", code: "Backslash", mod: true },
  { command: "toggle-home", code: "KeyH", mod: true, shiftKey: true },
  { command: "open-recent", code: "KeyO", mod: true },
  { command: "open-folder", code: "KeyO", mod: true, shiftKey: true },
  { command: "open-file", code: "KeyO", mod: true, altKey: true },
  { command: "open-graph", code: "KeyG", mod: true, shiftKey: true },
  { command: "open-calendar", code: "KeyC", mod: true, shiftKey: true },
];

/**
 * Shortcuts of the find bar in a note. They act on the focused pane's editor,
 * so they are not global commands in the registry above.
 */
export const FIND_SHORTCUTS = {
  find: { code: "KeyF", mod: true },
  replace: { code: "KeyH", mod: true },
  next: { key: "F3" },
  previous: { key: "F3", shiftKey: true },
  caseSensitive: { code: "KeyC", altKey: true },
  wholeWord: { code: "KeyW", altKey: true },
} satisfies Record<string, Shortcut>;

export function isMac(): boolean {
  return typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
}

export function isLinux(): boolean {
  return typeof navigator !== "undefined" && /linux/i.test(navigator.platform);
}

export function isWindows(): boolean {
  return typeof navigator !== "undefined" && /^win/i.test(navigator.platform);
}

export function matchesShortcut(event: KeyboardEvent, kb: Shortcut): boolean {
  if (kb.code !== undefined) {
    if (event.code !== kb.code) return false;
  } else if (kb.key !== undefined) {
    if (event.key.toLowerCase() !== kb.key.toLowerCase()) return false;
  } else {
    return false;
  }
  if (!!kb.shiftKey !== event.shiftKey) return false;
  if (!!kb.altKey !== event.altKey) return false;
  const mac = isMac();
  const modDown = mac ? event.metaKey : event.ctrlKey;
  const otherDown = mac ? event.ctrlKey : event.metaKey;
  if (!!kb.mod !== modDown || otherDown) return false;
  return true;
}

/** The tab a "go to tab" command targets: its position (1-8), or "last" for Ctrl+9. */
export function tabJumpTarget(command: GlobalCommand): number | "last" | null {
  const m = /^go-to-tab-(\d)$/.exec(command);
  if (!m) return null;
  return m[1] === "9" ? "last" : Number(m[1]);
}

export function bindingFor(command: GlobalCommand): Keybinding | undefined {
  return KEYBINDINGS.find((kb) => kb.command === command);
}

/** Physical key codes for punctuation, so hints show the symbol, not "Comma". */
const CODE_SYMBOLS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
};

/** Named keys shown as their symbol, which `ui/kbd` draws as an icon. */
const KEY_SYMBOLS: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Enter: "↵",
};

/** Key caps for a shortcut, e.g. ["Ctrl", "Shift", "O"] or ["⌘", "⇧", "O"]. */
export function shortcutKeys(kb: Shortcut): string[] {
  const mac = isMac();
  const keys: string[] = [];
  if (kb.mod) keys.push(mac ? "⌘" : "Ctrl");
  if (kb.altKey) keys.push(mac ? "⌥" : "Alt");
  if (kb.shiftKey) keys.push(mac ? "⇧" : "Shift");
  const main = kb.code ? (CODE_SYMBOLS[kb.code] ?? kb.code.replace(/^Key|^Digit/, "")) : (KEY_SYMBOLS[kb.key ?? ""] ?? kb.key ?? "");
  keys.push(main.length === 1 ? main.toUpperCase() : main);
  return keys;
}

/** One-line label, e.g. "Ctrl+Shift+O" or "⌘⇧O". */
export function formatShortcut(kb: Shortcut): string {
  return shortcutKeys(kb).join(isMac() ? "" : "+");
}

/** A click with a key held, as a menu shows it, e.g. "Ctrl+Click" or "⌘Click". */
export function formatClick(key: "mod" | "alt"): string {
  if (isMac()) return `${key === "mod" ? "⌘" : "⌥"}Click`;
  return `${key === "mod" ? "Ctrl" : "Alt"}+Click`;
}

export function isEditableTarget(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
  );
}
