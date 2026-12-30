import { useStore } from "@/store";
import { KindIcon } from "@/components/KindIcon";
import { useIsBoard } from "@/components/FileIcon";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import React, { useLayoutEffect, useRef } from "react";
import { HoverCard } from "radix-ui";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { baseName, dirName, isPdfPath, pathSegments, splitExtension } from "@/lib/paths";
import { isAbsolutePath } from "@/lib/links";
import { usePanePath } from "@/components/editor/PaneContext";
import { TruncatedTip } from "@/components/ui/tooltip";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { ChevronDown, ClipboardCopy, Copy, Ellipsis, FilePen, FolderGit2, FolderOpen, FolderSearch, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { copyPath, revealInFileManager } from "@/lib/fileActions";
import { createNoteFromPdf } from "@/lib/pdfNote";
import { useNoteLabel } from "@/lib/noteLabel";
import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";

interface BreadcrumbsProps {
  path?: string | null;
  /** The note this trail ends in, named as the "show notes by" setting says. */
  file?: string;
  className?: string;
}

const CRUMB =
  "flex h-7 cursor-pointer items-center rounded-lg px-2 outline-none transition-colors";
const FOLDER_CRUMB = "text-muted-foreground hover:text-foreground focus-visible:text-foreground";
/** The fill behind the root and the last segment while pointed at or focused. */
const CRUMB_FILL = "hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]";
/** The last segment, shared by its button and the field that takes its place, so editing moves nothing. */
const NAME_CRUMB = "max-w-[480px] gap-1 font-semibold text-foreground";
/** Two presses this close in time and place are a double-click. */
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_SLOP = 6;
/** A path segment that only shows where the file lives: nothing to press. */
const PATH_CRUMB = "flex h-7 max-w-[160px] items-center px-2 text-muted-foreground";

/** What a new name in the trail goes to: a note's title, or the file or folder itself. */
type Renames = "title" | "file" | "folder";
const FIELD_LABEL: Record<Renames, string> = { title: "Title", file: "File name", folder: "Folder name" };

interface NameEdit {
  /** The file or folder being renamed, which may no longer be the one the trail shows. */
  path: string;
  /** What the field held at first: the name as the trail showed it. */
  initial: string;
  value: string;
  renames: Renames;
}

/**
 * Renaming a file or folder from its name in the trail, in place.
 * Enter or leaving the field keeps the change; Escape drops it.
 */
function useNameEdit(path: string, label: string, renames: Renames) {
  const commitTitle = useStore((state) => state.commitTitle);
  const renameFile = useStore((state) => state.renameFile);
  const renameFolder = useStore((state) => state.renameFolder);
  const [edit, setEdit] = useState<NameEdit | null>(null);
  // Read by blur and unmount, which must not see an edit that already ended.
  const editRef = useRef<NameEdit | null>(null);
  // Shown while it is being written, so the old name doesn't flash back.
  const [saving, setSaving] = useState<{ path: string; value: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Left from the keyboard: focus goes back to the name, not to the page.
  const refocus = useRef(false);

  const update = (next: NameEdit | null) => {
    editRef.current = next;
    setEdit(next);
  };

  const shown = saving?.path === path ? saving.value : label;
  const start = () => update({ path, initial: shown, value: shown, renames });

  const commit = () => {
    const current = editRef.current;
    if (!current) return;
    update(null);
    const value = current.value.trim();
    if (!value || value === current.initial) return;
    const written = { path: current.path, value };
    setSaving(written);
    const done = current.renames === "title"
      ? commitTitle(current.path, value)
      : (current.renames === "folder" ? renameFolder : renameFile)(current.path, value).then((failed) => {
          if (failed) toast.error(`Couldn't rename the ${current.renames}`, { description: failed });
        });
    void done.finally(() => setSaving((s) => (s === written ? null : s)));
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // The pane went on to something else with the field still open.
  useEffect(() => {
    if (editRef.current && editRef.current.path !== path) commitRef.current();
  }, [path]);

  // Removing a focused input fires no blur. StrictMode also runs this cleanup
  // on mount, so only commit if it really went away.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) commitRef.current();
      });
    };
  }, []);

  const editing = edit !== null;
  useLayoutEffect(() => {
    if (editing) {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      // The name, ready to be typed over; a file's extension stays out of it.
      const end = editRef.current?.renames === "file" ? splitExtension(input.value).stem.length : input.value.length;
      input.setSelectionRange(0, end);
    } else if (refocus.current) {
      refocus.current = false;
      buttonRef.current?.focus();
    }
  }, [editing]);

  // Keys typed into the field are the field's. This listens on the input itself,
  // before anything around it (such as the PDF viewer's page keys) can act on them.
  useEffect(() => {
    const input = inputRef.current;
    if (!editing || !input) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Enter also confirms what an input method is composing.
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        refocus.current = true;
        if (event.key === "Enter") commitRef.current();
        else update(null);
        return;
      }
      // Shortcuts with a modifier still reach the app.
      if (!event.ctrlKey && !event.metaKey && !event.altKey) event.stopPropagation();
    };
    input.addEventListener("keydown", onKeyDown);
    return () => input.removeEventListener("keydown", onKeyDown);
  }, [editing]);

  const field = edit && (
    // The border stands in for a pixel of padding, so the text stays where the name was.
    // The chevron goes: while it is a field there is no menu to open.
    <span className={cn(CRUMB, NAME_CRUMB, "cursor-text border border-primary bg-muted/60 px-[7px]")}>
      <span className="relative min-w-6">
        {/* Sizes the box to what is typed, as the name sized the button. */}
        <span aria-hidden="true" className="invisible block truncate whitespace-pre pr-px">
          {edit.value || " "}
        </span>
        <input
          ref={inputRef}
          type="text"
          aria-label={FIELD_LABEL[edit.renames]}
          value={edit.value}
          onChange={(e) => update({ ...edit, value: e.target.value })}
          onBlur={commit}
          spellCheck={false}
          autoComplete="off"
          className="absolute inset-0 size-full min-w-0 select-text border-0 bg-transparent p-0 text-foreground outline-none"
        />
      </span>
    </span>
  );

  return { field, shown, start, buttonRef };
}

/**
 * The last name in the trail: a press opens its actions, as in a chat's title
 * menu, and a double-click renames it in place instead.
 */
function NameMenu({ path, label, renames, current = true, children }: {
  path: string;
  label: string;
  renames: Renames;
  /** It is the page shown, as part of a trail of links. */
  current?: boolean;
  /** The menu's items. */
  children: React.ReactNode;
}) {
  // Set when an item is chosen: focus then goes where the action takes it (the rename
  // dialog, the copy), not back to the crumb, which made the two fight over it.
  const chose = useRef(false);
  const [open, setOpen] = useState(false);
  const name = useNameEdit(path, label, renames);
  // A board has no title field above it, so a new board asks for its name here.
  const board = useIsBoard(path);
  const wantsFocus = useStore((s) => s.focusTitlePath === path);
  const clearFocusTitle = useStore((s) => s.clearFocusTitle);
  useEffect(() => {
    if (!board || !wantsFocus) return;
    clearFocusTitle();
    name.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, wantsFocus, clearFocusTitle]);
  const rename = () => {
    chose.current = true;
    setOpen(false);
    name.start();
  };

  // The menu opens on the first press and is modal, so the second press of a
  // double-click never reaches the button: it is caught here, on its way down.
  const stopWatching = useRef<(() => void) | null>(null);
  const watchForSecondPress = (first: React.PointerEvent) => {
    stopWatching.current?.();
    const { timeStamp: at, clientX: x, clientY: y } = first;
    const onPress = (press: PointerEvent) => {
      stop();
      if (press.button !== 0 || press.timeStamp - at > DOUBLE_CLICK_MS) return;
      if (Math.abs(press.clientX - x) > DOUBLE_CLICK_SLOP || Math.abs(press.clientY - y) > DOUBLE_CLICK_SLOP) return;
      // Neither the menu nor the page gets it: the page would take focus from the field.
      press.preventDefault();
      press.stopPropagation();
      rename();
    };
    const timer = setTimeout(() => stop(), DOUBLE_CLICK_MS);
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onPress, true);
      stopWatching.current = null;
    };
    document.addEventListener("pointerdown", onPress, true);
    stopWatching.current = stop;
  };
  useEffect(() => () => stopWatching.current?.(), []);

  if (name.field) return name.field;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <TruncatedTip label={name.shown}>
        <DropdownMenuTrigger asChild>
          <button
            ref={name.buttonRef}
            type="button"
            aria-current={current ? "page" : undefined}
            onPointerDown={(event) => {
              if (event.button === 0 && !event.ctrlKey && !open) watchForSecondPress(event);
            }}
            // Should the first press not have opened the menu.
            onDoubleClick={rename}
            // Open from aria-expanded: the tooltip shares this element and writes its own data-state over the menu's.
            className={cn(CRUMB, NAME_CRUMB, CRUMB_FILL, "group/crumb aria-expanded:bg-foreground/[0.11]")}
          >
            <span data-truncate className="min-w-0 truncate">{name.shown}</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-[color,rotate] duration-100 ease-[var(--ease-ui)] group-hover/crumb:text-foreground group-aria-expanded/crumb:rotate-180 group-aria-expanded/crumb:text-foreground" />
          </button>
        </DropdownMenuTrigger>
      </TruncatedTip>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className="min-w-52"
        onClick={() => (chose.current = true)}
        onCloseAutoFocus={(event) => {
          if (!chose.current) return;
          chose.current = false;
          event.preventDefault();
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Pins a file or folder to the top of the sidebar, or takes it off. */
function PinItem({ path, kind }: { path: string; kind: string }) {
  const pinNote = useStore((state) => state.pinNote);
  const unpinNote = useStore((state) => state.unpinNote);
  const pinned = useStore((state) => state.pinnedNotePaths.includes(path));
  return (
    <DropdownMenuItem onSelect={() => void (pinned ? unpinNote : pinNote)(path)}>
      {pinned ? <PinOff /> : <Pin />} {pinned ? "Unpin" : "Pin"} {kind}
    </DropdownMenuItem>
  );
}

/**
 * The actions of a note, board or PDF.
 * A single opened file has no folder around it to pin, copy or delete it in,
 * so its menu also carries the ways to open the folders around it.
 */
function FileMenu({ file, label, loose }: { file: string; label: string; loose?: boolean }) {
  const openRename = useStore((state) => state.openRename);
  const openDelete = useStore((state) => state.openDelete);
  const duplicateNote = useStore((state) => state.duplicateNote);
  const openPath = useStore((state) => state.openPath);
  const pdf = isPdfPath(file);
  // What the name in the trail is: the file's name, or the note's title.
  const renamesFile = useStore((state) => !!loose || state.noteLabel === "filename" || pdf);
  const board = useIsBoard(file);
  const kind = pdf ? "PDF" : board ? "board" : "note";
  const dir = dirName(file);
  // For a loose file, the repository around it (if any) is another place to open.
  const [repoRoot, setRepoRoot] = useState<string | null>(null);
  useEffect(() => {
    if (!loose) return;
    invoke<string | null>("repo_root_of", { path: file })
      .then(setRepoRoot)
      .catch(() => setRepoRoot(null));
  }, [file, loose]);

  return (
    <NameMenu path={file} label={label} renames={renamesFile ? "file" : "title"} current={!loose}>
      {!loose && (
        <>
          <PinItem path={file} kind={kind} />
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuItem onSelect={() => openRename(file)}>
        <Pencil /> Rename file
        <DropdownMenuShortcut>{formatShortcut(bindingFor("rename-file")!)}</DropdownMenuShortcut>
      </DropdownMenuItem>
      {!loose && !pdf && (
        <DropdownMenuItem onSelect={() => duplicateNote(file)}>
          <Copy /> Duplicate
        </DropdownMenuItem>
      )}
      {pdf && (
        <DropdownMenuItem onSelect={() => void createNoteFromPdf(file)}>
          <FilePen />
          Create Markdown note
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      {loose && (
        <DropdownMenuItem onSelect={() => void openPath(dir)}>
          <FolderOpen /> Open containing folder
        </DropdownMenuItem>
      )}
      {loose && repoRoot && repoRoot !== dir && (
        <DropdownMenuItem onSelect={() => void openPath(repoRoot)}>
          <FolderGit2 /> Open repository root
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => revealInFileManager(file)}>
        <FolderSearch /> Reveal in file manager
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void copyPath(file)}>
        <ClipboardCopy /> Copy path
      </DropdownMenuItem>
      {!loose && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => openDelete(file, label)}>
            <Trash2 /> Delete {kind}
          </DropdownMenuItem>
        </>
      )}
    </NameMenu>
  );
}

/** The actions of the folder whose overview is shown. */
function FolderMenu({ folder, label }: { folder: string; label: string }) {
  const openRename = useStore((state) => state.openRename);
  const openDelete = useStore((state) => state.openDelete);

  return (
    <NameMenu path={folder} label={label} renames="folder">
      <PinItem path={folder} kind="folder" />
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => openRename(folder, true)}>
        <Pencil /> Rename folder
        <DropdownMenuShortcut>{formatShortcut(bindingFor("rename-file")!)}</DropdownMenuShortcut>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => revealInFileManager(folder)}>
        <FolderSearch /> Reveal in file manager
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void copyPath(folder)}>
        <ClipboardCopy /> Copy path
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => openDelete(folder, label, true)}>
        <Trash2 /> Delete folder
      </DropdownMenuItem>
    </NameMenu>
  );
}

/**
 * Breadcrumb for a single opened file: the folders it lives in, read-only, ending
 * in the file's menu. The folder segments are a trail to read, not a way to move:
 * the menu is where its folder (and repository) are opened.
 */
function LooseFileCrumb({ filePath, className }: { filePath: string; className?: string }) {
  const home = useStore((state) => state.homeDir);
  const folders = pathSegments(dirName(filePath), home);

  const items: Crumb[] = [
    ...folders.map((label, i) => ({ key: `folder-${i}`, label, folderPath: null })),
    { key: "active", label: baseName(filePath), folderPath: undefined, file: filePath, loose: true },
  ];

  return <CollapsingCrumbs items={items} className={className} readOnly rootIcon={false} />;
}

export function Breadcrumbs({ path, file, className }: BreadcrumbsProps) {
  const currentFolder = useStore((state) => state.currentFolder);
  const navigateToFolder = useStore((state) => state.navigateToFolder);
  const rootName = useStore((state) => (state.target ? baseName(state.target.path) : "Folder"));
  const labelOf = useNoteLabel();
  const fileTitle = useStore((state) =>
    file ? state.noteCache[file]?.title || findEntryByPath(state.entries, file)?.name : undefined,
  );

  const panePath = usePanePath();
  const looseFile = useStore((state) => {
    if (state.target?.kind === "file") return panePath ?? state.target.path;
    // A note reached through a link to a file outside the open folder.
    return panePath && isAbsolutePath(panePath) ? panePath : null;
  });
  if (looseFile) return <LooseFileCrumb filePath={looseFile} className={className} />;

  const targetPath = path !== undefined ? path : currentFolder;
  const segments = targetPath ? targetPath.split("/") : [];

  // Everything between the root and the last item can collapse.
  const items: Crumb[] = [
    { key: "root", label: rootName, folderPath: null },
    ...segments.map((folder, i) => {
      const folderPath = segments.slice(0, i + 1).join("/");
      // The last segment stays the same one when it is renamed, so it keeps the focus. No folder's path starts with a slash.
      return { key: !file && i === segments.length - 1 ? "/last" : folderPath, label: folder, folderPath };
    }),
    ...(file ? [{ key: "/last", label: labelOf(file, fileTitle), folderPath: undefined, file }] : []),
  ];

  return (
    <CollapsingCrumbs
      items={items}
      className={className}
      onNavigate={(folderPath) => navigateToFolder(folderPath)}
    />
  );
}

interface Crumb {
  key: string;
  label: string;
  /** Folder to open when clicked; `undefined` = the current (non-link) item. */
  folderPath: string | null | undefined;
  /** The file this item is: clicking it opens the file's actions. */
  file?: string;
  /** The file was opened on its own, with no folder around it. */
  loose?: boolean;
}

/**
 * Breadcrumbs that fold their middle segments into "…" when they stop fitting.
 * The folded segments appear in a hover card at the "…".
 */
function CollapsingCrumbs({
  items,
  className,
  onNavigate,
  readOnly = false,
  rootIcon = true,
}: {
  items: Crumb[];
  className?: string;
  onNavigate?: (folderPath: string | null) => void;
  /** The trail only shows where something lives: its folder segments are not links. */
  readOnly?: boolean;
  /** Draw the first segment as a folder icon instead of its name. */
  rootIcon?: boolean;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const richIcons = useStore((state) => state.iconStyle === "rich");
  const [hidden, setHidden] = useState(0);
  const maxHidden = Math.max(0, items.length - 2);
  const itemsKey = items.map((i) => i.key + i.label).join("/");

  // Start from the full path whenever it, or the available width, changes...
  useLayoutEffect(() => {
    setHidden(0);
  }, [itemsKey]);
  useLayoutEffect(() => {
    const outer = outerRef.current;
    // Tests render in a DOM without ResizeObserver; the trail then just stays full.
    if (!outer || typeof ResizeObserver === "undefined") return;
    let last = outer.clientWidth;
    const observer = new ResizeObserver(() => {
      if (outer.clientWidth !== last) {
        last = outer.clientWidth;
        setHidden(0);
      }
    });
    observer.observe(outer);
    return () => observer.disconnect();
  }, []);
  // ...then fold one more segment at a time until it fits (before paint).
  useLayoutEffect(() => {
    const outer = outerRef.current;
    if (outer && outer.scrollWidth > outer.clientWidth + 1 && hidden < maxHidden) setHidden(hidden + 1);
  });

  const collapsed = items.slice(1, 1 + hidden);
  const visible = [items[0], ...items.slice(1 + hidden)];
  const separator = (
    <BreadcrumbSeparator className="shrink-0">
      <span className="relative flex size-3.5 items-center justify-center before:absolute before:h-3 before:w-px before:[transform:rotate(20deg)] before:bg-current" />
    </BreadcrumbSeparator>
  );

  // The root folder is a folder icon, not its name: the name is already in the
  // window and the tab, and the icon keeps the trail short.
  const renderItem = (item: Crumb) => {
    const isRoot = item === items[0];
    const iconRoot = isRoot && rootIcon;
    const animateRoot = iconRoot && richIcons;
    const content = iconRoot ? <KindIcon kind="folder" className="size-4" label={item.label} /> : item.label;
    const isLast = item.folderPath === undefined || item === items[items.length - 1];
    if (item.file) return <FileMenu file={item.file} label={item.label} loose={item.loose} />;
    if (isLast && item.folderPath) return <FolderMenu folder={item.folderPath} label={item.label} />;
    // The text is what gets measured for being cut off; the root's icon is not text.
    const text = iconRoot ? content : <span data-truncate className="block truncate">{content}</span>;
    return (
      // The root shows only an icon, so its name is always worth saying.
      <TruncatedTip label={item.label} always={iconRoot}>
        {isLast ? (
          <BreadcrumbPage className="flex h-7 max-w-[480px] items-center px-2 font-semibold text-foreground">
            {text}
          </BreadcrumbPage>
        ) : readOnly ? (
          <span className={PATH_CRUMB}>{text}</span>
        ) : (
          <BreadcrumbLink
            data-folder-crumb={animateRoot ? "" : undefined}
            onClick={() => onNavigate?.(item.folderPath ?? null)}
            className={cn(
              CRUMB,
              FOLDER_CRUMB,
              "max-w-[160px]",
              isRoot && [
                "press w-7 justify-center px-0",
                animateRoot ? "focus-visible:bg-foreground/[0.07]" : CRUMB_FILL,
              ],
            )}
          >
            {text}
          </BreadcrumbLink>
        )}
      </TruncatedTip>
    );
  };

  return (
    <div ref={outerRef} className={cn("-ml-1.5 flex min-w-0 select-none items-center overflow-hidden", className)}>
      <Breadcrumb className="min-w-0">
        {/* The crumbs carry their own padding, so the gaps between them are small. */}
        <BreadcrumbList className="flex-nowrap gap-0.5 text-[14px] sm:gap-0.5">
          <BreadcrumbItem>{renderItem(visible[0])}</BreadcrumbItem>
          {hidden > 0 && (
            <>
              {separator}
              <BreadcrumbItem>
                <HoverCard.Root openDelay={60} closeDelay={140}>
                  <HoverCard.Trigger asChild>
                    <button
                      type="button"
                      aria-label={`Show ${collapsed.length} hidden folders`}
                      className={cn(CRUMB, FOLDER_CRUMB, "press w-7 justify-center px-0 data-[state=open]:text-foreground")}
                    >
                      <Ellipsis className="size-4" />
                    </button>
                  </HoverCard.Trigger>
                  <HoverCard.Portal>
                    <HoverCard.Content
                      data-slot="popover-content"
                      side="bottom"
                      align="start"
                      sideOffset={6}
                      className="z-50 min-w-40 max-w-72 origin-[var(--radix-hover-card-content-transform-origin)] rounded-xl bg-popover p-1 text-popover-foreground animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
                    >
                      {collapsed.map((c) =>
                        readOnly ? (
                          <div key={c.key} className="flex w-full items-center px-2 py-1.5 text-sm text-muted-foreground">
                            <span className="truncate">{c.label}</span>
                          </div>
                        ) : (
                          <button
                            key={c.key}
                            type="button"
                            onClick={() => onNavigate?.(c.folderPath ?? null)}
                            className="flex w-full items-center rounded-lg px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            <span className="truncate">{c.label}</span>
                          </button>
                        ),
                      )}
                    </HoverCard.Content>
                  </HoverCard.Portal>
                </HoverCard.Root>
              </BreadcrumbItem>
            </>
          )}
          {visible.slice(1).map((item) => (
            <React.Fragment key={item.key}>
              {separator}
              <BreadcrumbItem>{renderItem(item)}</BreadcrumbItem>
            </React.Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
    </div>
  );
}
