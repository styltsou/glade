/**
 * Storybook stand-in for the Tauri APIs.
 *
 * Stories run in a plain browser, so every `@tauri-apps/*` import in the app is
 * aliased here by `.storybook/main.ts`. Keep the handful of calls made by the
 * editor (link classification, local images, clipboard, dialogs) useful.
 */

const NOTES_ROOT = "/Users/you/Notes";
const MODIFIED = "2026-06-12T09:30:00.000Z";

const SAMPLE_NOTES: Record<string, { title: string; body: string; tags: string[] }> = {
  "Editor blocks.md": {
    title: "Editor blocks",
    body: "# Editor blocks\n\nA showcase note for the rich editor.\n",
    tags: ["notes", "editor"],
  },
  "Daily notes.md": {
    title: "Daily notes",
    body: "# Daily notes\n\n- [x] Capture ideas\n- [ ] Tidy the desk\n",
    tags: ["journal"],
  },
  "Project plan.md": {
    title: "Project plan",
    body: "# Project plan\n\nShip the editor improvements this month.\n",
    tags: ["work", "planning"],
  },
};

let clipboard = "";

const IMAGE_PALETTES = [
  ["#6d8bff", "#a26bf5", "#f8a76b"],
  ["#ff8a5b", "#d64c7f", "#5a3ec8"],
  ["#43c6ac", "#2f80ed", "#6e48aa"],
  ["#f7b267", "#f4845f", "#8e5572"],
];

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function hashString(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i++) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

function placeholderSvg(path: string) {
  const label = escapeXml(path.split("/").pop() || "image");
  const [a, b, c] = IMAGE_PALETTES[hashString(path) % IMAGE_PALETTES.length];
  const id = `g${hashString(path)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <defs>
      <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${a}"/>
        <stop offset="0.55" stop-color="${b}"/>
        <stop offset="1" stop-color="${c}"/>
      </linearGradient>
    </defs>
    <rect width="640" height="360" fill="url(#${id})"/>
    <circle cx="492" cy="104" r="44" fill="#ffffff" fill-opacity="0.85"/>
    <path d="M0 286 L150 172 L276 262 L390 146 L640 302 L640 360 L0 360 Z" fill="#172033" fill-opacity="0.5"/>
    <path d="M0 322 L196 238 L332 302 L472 226 L640 322 L640 360 L0 360 Z" fill="#0b1220" fill-opacity="0.62"/>
    <text x="24" y="332" font-family="system-ui, -apple-system, sans-serif" font-size="18" fill="#ffffff" fill-opacity="0.92">${label}</text>
  </svg>`;
}

function normalizeNotePath(path: string) {
  return path.startsWith(`${NOTES_ROOT}/`) ? path.slice(NOTES_ROOT.length + 1) : path;
}

function noteTitle(rel: string) {
  return SAMPLE_NOTES[rel]?.title ?? (rel.split("/").pop() ?? rel).replace(/\.(md|markdown|mdx)$/i, "");
}

function makeNote(rel: string) {
  const sample = SAMPLE_NOTES[rel];
  const title = noteTitle(rel);
  const body = sample?.body ?? `# ${title}\n\nThis note is a Storybook placeholder.\n`;
  return {
    id: rel,
    path: rel,
    title,
    tags: sample?.tags ?? [],
    created: MODIFIED,
    updated: MODIFIED,
    body,
    preview: body.replace(/[#*`\[\]_-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120),
    properties: { status: "none", yaml: "", entries: [] },
  };
}

function resolveKnown(rel: string) {
  if (Object.prototype.hasOwnProperty.call(SAMPLE_NOTES, rel)) return rel;
  const basename = rel.split("/").pop() ?? rel;
  if (!basename.includes(".")) {
    const withMd = `${rel}.md`;
    if (Object.prototype.hasOwnProperty.call(SAMPLE_NOTES, withMd)) return withMd;
  }
  const byTitle = Object.keys(SAMPLE_NOTES).find(
    (path) => path.replace(/\.md$/i, "").toLowerCase() === rel.toLowerCase(),
  );
  return byTitle ?? null;
}

function classifyHref(from: string, rawHref: string) {
  const href = String(rawHref ?? "").trim();
  if (/^(https?:|mailto:)/i.test(href)) {
    return { href, kind: "web" as const, abs: null, rel: null };
  }
  if (href.startsWith("#")) {
    return { href, kind: "anchor" as const, abs: null, rel: null };
  }

  const wikiMatch = /^\[\[([^\[\]\r\n|]+)\]\]$/.exec(href);
  const wiki = wikiMatch?.[1] ?? null;
  let raw = wiki ?? href.replace(/[?#].*$/, "");
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // keep what was written
  }

  const fromAbs = from.startsWith("/") ? from : `${NOTES_ROOT}/${from}`;
  const base = fromAbs.split("/").slice(0, -1);
  const parts = raw.startsWith("/") ? raw.split("/") : [...base];
  if (!raw.startsWith("/")) {
    for (const segment of raw.split("/")) {
      if (segment === "..") parts.pop();
      else if (segment && segment !== ".") parts.push(segment);
    }
  }

  let abs = parts.join("/");
  if (wiki && !/\.[a-z0-9]+$/i.test(abs)) abs = `${abs}.md`;

  const inside = abs === NOTES_ROOT || abs.startsWith(`${NOTES_ROOT}/`);
  const rel = inside ? abs.slice(NOTES_ROOT.length + 1) : null;
  const known = rel ? resolveKnown(rel) : null;
  if (known) {
    return {
      href,
      kind: inside ? ("inside" as const) : ("outside" as const),
      abs: `${NOTES_ROOT}/${known}`,
      rel: inside ? known : null,
      modified: MODIFIED,
    };
  }

  const basename = abs.split("/").pop() ?? "";
  const ext = basename.includes(".") ? (basename.split(".").pop() ?? "").toLowerCase() : "";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"].includes(ext)) {
    return { href, kind: "image" as const, abs, rel, modified: MODIFIED };
  }
  if (["pdf", "txt", "csv", "json", "html", "canvas"].includes(ext)) {
    return { href, kind: "file" as const, abs, rel, modified: MODIFIED };
  }
  if (!inside) {
    return { href, kind: "outside" as const, abs, rel: null, modified: MODIFIED };
  }
  return { href, kind: "missing" as const, abs, rel, modified: null };
}

const vaultEntries = Object.keys(SAMPLE_NOTES).map((rel) => ({
  id: rel,
  name: noteTitle(rel),
  path: rel,
  is_dir: false,
  children: [],
  modified: MODIFIED,
  created_at: MODIFIED,
  tags: SAMPLE_NOTES[rel].tags,
}));

/** What a story says for itself, from `giveDesktop` in src/storybook/desktop.tsx. It goes first. */
const story = () =>
  (globalThis as { __gladeDesktop?: { invoke: (command: string, args: any) => unknown; convertFileSrc?: (path: string) => string } })
    .__gladeDesktop;

export async function invoke<T = unknown>(command: string, args: Record<string, any> = {}): Promise<T> {
  const answer = await story()?.invoke(command, args);
  if (answer !== undefined) return answer as T;
  switch (command) {
    case "classify_links": {
      const from = String(args.from ?? "");
      const hrefs: string[] = Array.isArray(args.hrefs) ? args.hrefs : [];
      return hrefs.map((href) => classifyHref(from, href)) as T;
    }
    case "read_note":
      return makeNote(normalizeNotePath(String(args.path ?? ""))) as T;
    case "read_note_raw":
      return makeNote(normalizeNotePath(String(args.path ?? ""))).body as T;
    case "list_vault":
      return vaultEntries as T;
    case "list_dir_markdown":
      return [] as T;
    case "list_tags":
      return [
        { name: "notes", count: 2 },
        { name: "editor", count: 1 },
        { name: "planning", count: 1 },
      ] as T;
    case "get_workspace_ui":
      return {
        expanded_folders: [],
        last_file: null,
        edit_mode: {},
        scroll: {},
        tabs: [],
        active_tab: 0,
        focused_pane: 0,
        recent_files: [],
      } as T;
    case "get_window_target":
      return { kind: "folder", path: NOTES_ROOT } as T;
    case "get_home_data":
      return { pinned_folders: [], recent_folders: [], recent_files: [] } as T;
    case "get_pinned_notes":
      return [] as T;
    case "assistant_session_options":
    case "assistant_agent_options":
    case "assistant_agents":
    case "assistant_auth_methods":
    case "assistant_chats_list":
      return [] as T;
    case "write_note":
    case "write_file":
    case "set_property":
    case "set_note_title":
    case "plugin:opener|reveal_item_in_dir":
      return null as T;
    default:
      return null as T;
  }
}

export function convertFileSrc(path: string, _protocol = "asset"): string {
  const own = story()?.convertFileSrc;
  if (own) return own(path);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(placeholderSvg(String(path)))}`;
}

export function isTauri() {
  return false;
}

export class Channel<T = unknown> {
  id = 0;
  onmessage: ((message: T) => void) | null = null;
  __TAURI_TO_IPC_KEY__ = true;
  toJSON() {
    return { __TAURI_TO_IPC_KEY__: true };
  }
}

const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();

export async function listen(event: string, handler: (event: { payload: unknown }) => void) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(handler);
  return () => { listeners.get(event)?.delete(handler); };
}

/** Also how a story sends what the desktop side would. */
export async function emit(event: string, payload?: unknown) {
  listeners.get(event)?.forEach((handler) => handler({ payload }));
}

export async function homeDir() {
  return "/Users/you";
}

export async function writeText(text: string) {
  clipboard = text;
  (globalThis as Record<string, unknown>).__gladeStorybookClipboard = text;
}

export async function readText() {
  return clipboard;
}

export async function open(options?: unknown) {
  return (await story()?.invoke("plugin:dialog|open", options)) ?? null;
}

export async function save() {
  return `${NOTES_ROOT}/diagram.png`;
}

export async function openUrl() {}

export async function relaunch() {}

export async function exit() {}

export async function check() {
  return null;
}

const windowEvents = {
  label: "main",
  listen: async () => () => {},
  once: async () => () => {},
  emit: async () => {},
  emitTo: async () => {},
};

export function getCurrentWindow() {
  return {
    ...windowEvents,
    isMaximized: async () => false,
    isMinimized: async () => false,
    isFocused: async () => true,
    maximize: async () => {},
    unmaximize: async () => {},
    minimize: async () => {},
    close: async () => {},
    show: async () => {},
    hide: async () => {},
    setFocus: async () => {},
    setTitle: async () => {},
    startDragging: async () => {},
    startResizeDragging: async () => {},
    onResized: async () => () => {},
    onMoved: async () => () => {},
    onCloseRequested: async () => () => {},
    onFocusChanged: async () => () => {},
    onScaleChanged: async () => () => {},
  };
}

export function getCurrentWebview() {
  return {
    ...windowEvents,
    onDragDropEvent: async () => () => {},
    setZoom: async () => {},
    clearAllBrowsingData: async () => {},
  };
}

export async function transformCallback() {
  return 0;
}

export async function addPluginListener() {
  return { unregister: async () => {} };
}

export async function checkPermissions() {
  return "granted";
}

export async function requestPermissions() {
  return "granted";
}

export class PluginListener {
  async unregister() {}
}

export class Resource {
  async close() {}
}

export const PermissionState = {
  GRANTED: "granted",
  DENIED: "denied",
  PROMPT: "prompt",
  PROMPT_WITH_RATIONALE: "prompt-with-rationale",
};
