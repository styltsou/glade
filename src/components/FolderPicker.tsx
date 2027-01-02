import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, Plus } from "lucide-react";
import { KindIcon } from "@/components/KindIcon";
import { sortEntries } from "@/components/sidebar/file-tree-helpers";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { selectTriggerClass } from "@/components/ui/select";
import { Tip } from "@/components/ui/tooltip";
import { badName } from "@/lib/calendarDates";
import { pathError } from "@/lib/dailyNotes";
import { baseName } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import type { VaultEntry } from "@/types";

/** Every folder, each right above what is in it, in the sidebar's order. */
export function folderPaths(entries: VaultEntry[]): string[] {
  return sortEntries(entries.filter((entry) => entry.is_dir)).flatMap((entry) => [entry.path, ...folderPaths(entry.children)]);
}

/** The folders a search finds: by the start of their name, then anywhere in it, then by where they are. */
export function findFolders(folders: string[], search: string): string[] {
  const wanted = search.toLowerCase();
  const rank = (path: string) => {
    const at = baseName(path).toLowerCase().indexOf(wanted);
    return at === 0 ? 0 : at > 0 ? 1 : path.toLowerCase().includes(wanted) ? 2 : 3;
  };
  return [0, 1, 2].flatMap((wantedRank) => folders.filter((path) => rank(path) === wantedRank));
}

/** More rows than this take long to draw, and nobody reads them. */
const MOST = 200;
/** How far each level moves in, as in the graph's folder filter. */
const STEP = 18;
/** cmdk takes no empty value, and the root's path is one. */
const keyOf = (path: string) => `/${path}`;
const errorText = (e: unknown) => String(e).replace(/^(Error|Invalid path): /, "");

/**
 * A folder inside the open one, from a list of them all, or a new one made right there. `value` is a
 * path, "" for the root, and may be a folder that doesn't exist yet.
 */
export function FolderPicker({ value, onPick, className, ...trigger }: {
  value: string;
  onPick: (path: string) => void;
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  /** The folder a new one is being named in. */
  const [parent, setParent] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const change = (next: boolean) => {
    setParent(null);
    setOpen(next);
  };

  return (
    // Modal, or a dialog around it keeps the wheel from scrolling the list.
    <Popover modal open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <button type="button" {...trigger} className={cn(selectTriggerClass, "min-w-0", className)}>
          <span className="flex min-w-0 items-center gap-2">
            <KindIcon kind="folder" className="size-4" />
            <span className="truncate">{value || "Root folder"}</span>
          </span>
          <ChevronDown aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        data-menu=""
        align="end"
        collisionPadding={8}
        className="w-(--radix-popover-trigger-width) min-w-72 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          if (parent === null) return;
          // One step back: the list stays.
          event.preventDefault();
          setParent(null);
          search.current?.focus();
        }}
      >
        <FolderList value={value} parent={parent} search={search} onParent={setParent} onPick={(path) => { change(false); if (path !== value) onPick(path); }} />
      </PopoverContent>
    </Popover>
  );
}

/** The list itself, for `FolderPicker` and for a dialog that only asks for a folder. */
export function FolderList({ value, parent, search, onParent, onPick }: {
  value: string;
  parent: string | null;
  search: React.RefObject<HTMLInputElement>;
  onParent: (path: string | null) => void;
  onPick: (path: string) => void;
}) {
  const entries = useStore((s) => s.entries);
  const makeFolder = useStore((s) => s.makeFolder);
  const root = useStore((s) => (s.target?.kind === "folder" ? baseName(s.target.path) : ""));
  const folders = useMemo(() => folderPaths(entries), [entries]);
  const [typed, setTyped] = useState("");
  const [active, setActive] = useState(keyOf(value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);

  const wanted = typed.trim().replace(/^\/+|\/+$/g, "");
  const found = wanted ? findFolders(folders, wanted) : folders;
  const shown = found.slice(0, MOST);
  // The one that is set is always there to see.
  if (!wanted && folders.includes(value) && !shown.includes(value)) shown.push(value);

  useEffect(() => {
    const frame = requestAnimationFrame(() => list.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
    // Only as it opens: cmdk does it for the keys.
  }, []);

  const create = async (path: string) => {
    if (busy) return;
    if (folders.includes(path)) return onPick(path);
    const wrong = pathError(path) ?? badName(path);
    if (wrong) return setError(wrong);
    setBusy(true);
    setError("");
    try {
      await makeFolder(path);
      onPick(path);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const nameIn = (path: string) => {
    setError("");
    onParent(path);
  };
  const composer = (path: string) => (
    <NewFolder
      inside={path}
      busy={busy}
      error={error}
      onType={() => setError("")}
      onCancel={() => onParent(null)}
      onCreate={(name) => void create(path ? `${path}/${name}` : name)}
    />
  );

  return (
    <Command
      label="Folders"
      shouldFilter={false}
      value={active}
      onValueChange={setActive}
      className="h-auto max-h-[min(22rem,var(--radix-popover-content-available-height,100vh))] bg-transparent"
    >
      <CommandInput ref={search} value={typed} onValueChange={(text) => { setTyped(text); setError(""); onParent(null); }} placeholder="Find or create a folder" />
      <CommandList ref={list} className="h-auto min-h-0 flex-1 p-1">
        {!wanted && <FolderRow path="" name="Root folder" detail={root} picked={value === ""} onPick={onPick} />}
        {!wanted && value !== "" && !folders.includes(value) && <FolderRow path={value} name={value} detail="Not created yet" picked onPick={onPick} />}
        {shown.map((path) => (
          <Fragment key={path}>
            {wanted
              ? <FolderRow path={path} name={baseName(path)} detail={path.split("/").slice(0, -1).join("/")} picked={path === value} onPick={onPick} />
              : <FolderRow path={path} name={baseName(path)} depth={path.split("/").length - 1} picked={path === value} onPick={onPick} onAdd={nameIn} />}
            {parent === path && <div style={{ paddingLeft: STEP * path.split("/").length }}>{composer(path)}</div>}
          </Fragment>
        ))}
        {found.length > shown.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">Type to find the other folders.</p>}
        {wanted && !folders.includes(wanted) && (
          <CommandItem value="new" disabled={busy} onSelect={() => void create(wanted)}>
            {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Plus />}
            <span className="min-w-0 truncate">Create “{wanted}”</span>
          </CommandItem>
        )}
      </CommandList>
      {wanted
        ? error && <p role="alert" className="border-t border-foreground/10 px-3 py-2 text-xs break-words text-destructive">{error}</p>
        : (
          <div className="border-t border-foreground/10 p-1">
            {parent === "" ? composer("") : (
              <button
                type="button"
                onClick={() => nameIn("")}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <Plus className="size-4" /> New folder
              </button>
            )}
          </div>
        )}
    </Command>
  );
}

function FolderRow({ path, name, detail, depth = 0, picked, onPick, onAdd }: {
  path: string;
  name: string;
  detail?: string;
  depth?: number;
  picked: boolean;
  onPick: (path: string) => void;
  onAdd?: (path: string) => void;
}) {
  return (
    <CommandItem value={keyOf(path)} onSelect={() => onPick(path)} className="group/folder h-8 py-0" style={{ paddingLeft: 8 + STEP * depth }}>
      {Array.from({ length: depth }, (_, level) => (
        <span key={level} aria-hidden className="absolute inset-y-0 w-px bg-foreground/15" style={{ left: 15.5 + STEP * level }} />
      ))}
      <KindIcon kind="folder" className="size-3.5 shrink-0 text-muted-foreground" richClassName="size-4" />
      <span className="min-w-0 truncate">{name}</span>
      {detail && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{detail}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {onAdd && (
          <Tip label="New folder inside">
            <button
              type="button"
              tabIndex={-1}
              aria-label={`New folder in ${name}`}
              onClick={(event) => {
                // The row under it would be picked.
                event.stopPropagation();
                onAdd(path);
              }}
              className="flex size-6 items-center justify-center rounded-sm opacity-0 outline-none group-data-[selected=true]/folder:opacity-100 hover:bg-foreground/10"
            >
              <Plus />
            </button>
          </Tip>
        )}
        {picked && <Check aria-label="Chosen" />}
      </span>
    </CommandItem>
  );
}

/** The name of a new folder, asked for where the folder will be. */
function NewFolder({ inside, busy, error, onType, onCancel, onCreate }: {
  inside: string;
  busy: boolean;
  error: string;
  onType: () => void;
  onCancel: () => void;
  onCreate: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const clean = name.trim().replace(/^\/+|\/+$/g, "");
  // In braces: newer Chromium returns a promise here, which React would call as the cleanup.
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest" }); }, [error]);

  return (
    <div ref={box} className="p-1">
      <div className="relative">
        <Input
          autoFocus
          aria-label={inside ? `New folder in ${inside}` : "New folder name"}
          aria-invalid={!!error}
          aria-describedby={error ? "new-folder-error" : undefined}
          value={name}
          readOnly={busy}
          placeholder="Folder name"
          spellCheck={false}
          autoComplete="off"
          className="h-8 pr-24"
          onChange={(event) => { setName(event.target.value); onType(); }}
          onBlur={() => { if (!clean) onCancel(); }}
          onKeyDown={(event) => {
            // The list takes the arrows and Enter otherwise.
            if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (clean) onCreate(clean);
          }}
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 text-[11px] text-muted-foreground">
          {busy ? <LoaderCircle className="size-3.5 motion-safe:animate-spin" /> : <><Kbd>Enter</Kbd>to create</>}
        </span>
      </div>
      {error && <p id="new-folder-error" role="alert" className="mt-1.5 px-0.5 text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}
