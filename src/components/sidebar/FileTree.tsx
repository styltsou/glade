import { useStore } from "@/store";
import { FileIcon } from "@/components/FileIcon";
import { KindIcon } from "@/components/KindIcon";
import { useState, useRef, useCallback, useEffect } from "react";
import { FolderPlus, Plus as PlusIcon } from "lucide-react";
import { sortEntries, filterByTags } from "./file-tree-helpers";
import { FileTreeNode } from "./FileTreeNode";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn, SIDEBAR_HEADING, SIDEBAR_SECTION } from "@/lib/utils";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { VaultEntry } from "@/types";
import { focusedItem, type TabDrop } from "@/lib/tabs";
import { hitTest, sameDrop } from "@/lib/paneDnd";
import { noteLabel } from "@/lib/noteLabel";
import { useShownEntries, withoutFolder } from "@/lib/shownFiles";
import { dailySettings, isSetUp } from "@/lib/dailyNotes";

function isDescendant(ancestorPath: string, nodePath: string): boolean {
  const ancestorParts = ancestorPath.split("/");
  const nodeParts = nodePath.split("/");
  
  if (ancestorParts.length >= nodeParts.length) return false;
  
  for (let i = 0; i < ancestorParts.length; i++) {
    if (ancestorParts[i] !== nodeParts[i]) return false;
  }
  return true;
}

/**
 * Brings the row of what the focused pane shows into view, or that of the
 * folded folder holding it, when something else is shown. Not when the tree is
 * scrolled or folded: it only follows what is open.
 */
function useRevealFocused(box: React.RefObject<HTMLElement | null>) {
  const item = useStore((state) => focusedItem(state.tabsState));
  const entries = useShownEntries();
  const loading = useStore((state) => state.isVaultLoading);
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (!item) revealed.current = null;
    if (!item || revealed.current === item) return;
    const row = box.current?.querySelector('[data-shown="focused"], [data-holds-focused]');
    // Not listed yet: a new file, or the tree is still being read.
    if (!box.current || !row) return;
    revealed.current = item;
    const view = box.current.getBoundingClientRect();
    const { top, bottom } = row.getBoundingClientRect();
    // A row that was just clicked is mostly in view already, and stays put.
    const middle = (top + bottom) / 2;
    if (middle < view.top) box.current.scrollTop -= view.top - top + REVEAL_MARGIN;
    else if (middle > view.bottom) box.current.scrollTop += bottom - view.bottom + REVEAL_MARGIN;
  }, [box, item, entries, loading]);
}
const REVEAL_MARGIN = 8;

function FileTreeSkeleton() {
  const rows = [
    { indent: 0, width: "w-6/12" },
    { indent: 1, width: "w-full" },
    { indent: 1, width: "w-6/12" },
    { indent: 2, width: "w-8/12" },
    { indent: 3, width: "w-full" },
    { indent: 3, width: "w-full" },
    { indent: 2, width: "w-full" },
    { indent: 1, width: "w-full" },
    { indent: 0, width: "w-8/12" },
    { indent: 1, width: "w-full" },
    { indent: 0, width: "w-full" },
    { indent: 0, width: "w-full" },
  ];

  return (
    <div className="space-y-4 px-0 pt-2">
      {rows.map((row, i) => (
        <div
          key={i}
          className="flex items-center w-full px-2"
          style={{ paddingLeft: `${10 + row.indent * 17}px` }}
        >
          <Skeleton className={`h-4 rounded-md ${row.width} bg-foreground/10`} />
        </div>
      ))}
    </div>
  );
}

function DragGhost({ label, path, type, pos }: { label: string; path: string; type: string; pos: { x: number; y: number } | null }) {
  if (!pos) return null;
  return (
    <div
      style={{
        position: "fixed",
        left: pos.x + 14,
        top: pos.y - 14,
        pointerEvents: "none",
        zIndex: 9999,
        background: "hsl(var(--background))",
        border: "1px solid hsl(var(--primary))",
        borderRadius: 6,
        padding: "4px 10px 4px 8px",
        fontSize: 13,
        color: "hsl(var(--foreground))",
        display: "flex",
        alignItems: "center",
        gap: 6,
        boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
        maxWidth: 280,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {type === "folder" ? <KindIcon kind="folder" className="size-3.5 shrink-0" richClassName="size-4" /> : <FileIcon path={path} className="size-3.5 shrink-0" richClassName="size-4" />}
      <span className="truncate">{label}</span>
    </div>
  );
}

export function FileTree() {
  const entries = useShownEntries();
  const isVaultsLoading = useStore((state) => state.isVaultLoading);
  const createNote = useStore((state) => state.createNote);
  const openCreateFolder = useStore((state) => state.openCreateFolder);
  const activeTagFilters = useStore((state) => state.activeTagFilters);
  const moveEntry = useStore((state) => state.moveEntry);
  const expandedFolders = useStore((state) => state.expandedFolders);
  const toggleFolderExpanded = useStore((state) => state.toggleFolderExpanded);

  const filteredByTags = filterByTags(entries, activeTagFilters);
  const sortedEntries = sortEntries(filteredByTags);
  // Left out of the tree only: search, links, pins and the calendar still have it. "" is the root, which can't be.
  const hidden = useStore((state) => (state.daily?.hidden && isSetUp(state.daily) ? dailySettings(state.daily).folder : ""));
  const listed = hidden ? withoutFolder(sortedEntries, hidden) : sortedEntries;

  const scrollRef = useRef<HTMLDivElement>(null);
  useRevealFocused(scrollRef);

  const [dragState, setDragState] = useState<{ id: string; name: string; type: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<{ id: string; name: string; type: string } | null>(null);
  const dropTargetRef = useRef<string | null>(null);
  const paneTargetRef = useRef<TabDrop | null>(null);
  const lastMouseRef = useRef<{ x: number; y: number } | null>(null);
  const expandTimerRef = useRef<NodeJS.Timeout | null>(null);

  const clearExpandTimer = useCallback(() => {
    if (expandTimerRef.current) {
      clearTimeout(expandTimerRef.current);
      expandTimerRef.current = null;
    }
  }, []);

  const cancelDrag = useCallback(() => {
    paneTargetRef.current = null;
    useStore.getState().setTabDropTarget(null);
    document.documentElement.removeAttribute("data-dragging-tab");
    dragRef.current = null;
    dropTargetRef.current = null;
    lastMouseRef.current = null;
    clearExpandTimer();
    setDragState(null);
    setDropTarget(null);
    setGhostPos(null);
  }, [clearExpandTimer]);

  useEffect(() => {
    if (!dragState) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        cancelDrag();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dragState, cancelDrag]);

  const getFolderDropTarget = useCallback((ev: MouseEvent): string | null => {
    if (!dragRef.current) return null;
    
    const elements = document.elementsFromPoint(ev.clientX, ev.clientY);
    for (const el of elements) {
      if (el.getAttribute?.("data-slot")?.startsWith("context-menu")) continue;
      const id = el.getAttribute?.("data-folder-id");
      if (!id) continue;
      if (id === dragRef.current.id) continue;
      if (dragRef.current.type === "folder" && isDescendant(dragRef.current.id, id)) continue;
      return id;
    }
    return null;
  }, [sortedEntries]);

  const handleMouseDown = useCallback((e: React.MouseEvent, item: VaultEntry) => {
    if (e.button !== 0) return;
    const hasOpenContextMenu = document.querySelector('[data-radix-collection-item]') !== null;
    if (hasOpenContextMenu) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;

    function onMove(ev: MouseEvent) {
      lastMouseRef.current = { x: ev.clientX, y: ev.clientY };
      
      if (!started && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 5) {
        started = true;
        document.documentElement.setAttribute("data-dragging-tab", "");
        const name = item.is_dir ? item.name : noteLabel(useStore.getState().noteLabel, item.path, item.name);
        dragRef.current = { id: item.path, name, type: item.is_dir ? "folder" : "note" };
        setDragState({ id: item.path, name, type: item.is_dir ? "folder" : "note" });
      }
      
      if (!started) return;
      
      setGhostPos({ x: ev.clientX, y: ev.clientY });

      // Over a pane or a tab bar: open it there, or split it off (notes and folders).
      const paneTarget = hitTest(ev.clientX, ev.clientY, useStore.getState().tabsState.groups.length);
      if (!sameDrop(paneTarget, paneTargetRef.current)) {
        paneTargetRef.current = paneTarget;
        useStore.getState().setTabDropTarget(paneTarget);
      }
      if (paneTarget) {
        if (dropTargetRef.current !== null) {
          dropTargetRef.current = null;
          setDropTarget(null);
          clearExpandTimer();
        }
        return;
      }

      const target = getFolderDropTarget(ev);
      if (target) {
        if (dropTargetRef.current !== target) {
          dropTargetRef.current = target;
          setDropTarget(target);

          if (!expandedFolders.includes(target)) {
            if (!expandTimerRef.current) {
              expandTimerRef.current = setTimeout(() => {
                toggleFolderExpanded(target);
              }, 400);
            }
          }
        }
        return;
      }

      const elements = document.elementsFromPoint(ev.clientX, ev.clientY);
      const isOverContextMenu = elements.some(el => el.getAttribute?.("data-slot")?.startsWith("context-menu"));
      if (isOverContextMenu) {
        if (dropTargetRef.current !== null) {
          dropTargetRef.current = null;
          setDropTarget(null);
          clearExpandTimer();
        }
        return;
      }

      const rd = document.getElementById("root-drop");
      const rdRect = rd?.getBoundingClientRect();
      if (rdRect && ev.clientX >= rdRect.left && ev.clientX <= rdRect.right && ev.clientY >= rdRect.top && ev.clientY <= rdRect.bottom) {
        if (dropTargetRef.current !== "__root__") {
          dropTargetRef.current = "__root__";
          setDropTarget("__root__");
        }
        return;
      }

      if (dropTargetRef.current !== null && dropTargetRef.current !== "__root__") {
        dropTargetRef.current = null;
        setDropTarget(null);
        clearExpandTimer();
      }
    }

    function onUp() {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      clearExpandTimer();

      const target = dropTargetRef.current;
      const paneTarget = paneTargetRef.current;
      paneTargetRef.current = null;
      useStore.getState().setTabDropTarget(null);
      document.documentElement.removeAttribute("data-dragging-tab");

      if (started && dragRef.current && paneTarget) {
        const view = dragRef.current.type === "folder" ? { path: null, folder: dragRef.current.id } : { path: dragRef.current.id };
        useStore.getState().dropViewAt(view, paneTarget);
      } else if (started && dragRef.current && target) {
        const fromPath = dragRef.current.id;
        let toPath: string;

        if (target === "__root__") {
          const fileName = fromPath.split("/").pop()!;
          toPath = fileName;
        } else {
          toPath = `${target}/${fromPath.split("/").pop()}`;
        }

        if (fromPath !== toPath) {
          moveEntry(fromPath, toPath);
        }
      }

      dragRef.current = null;
      dropTargetRef.current = null;
      lastMouseRef.current = null;
      setDragState(null);
      setDropTarget(null);
      setGhostPos(null);
    }

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, [moveEntry, getFolderDropTarget, clearExpandTimer, expandedFolders, toggleFolderExpanded]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className={cn(SIDEBAR_SECTION, "mb-1 box-content flex h-8 shrink-0 items-center justify-between pr-[9px] pl-4")}>
        <span className={SIDEBAR_HEADING}>Notes</span>
        <div className="flex items-center gap-0.5">
          {!isVaultsLoading && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    className="size-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] active:bg-foreground/[0.09] transition-colors cursor-pointer"
                    onClick={() => openCreateFolder()}
                  >
                    <FolderPlus className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p className="flex items-center gap-2">New folder<span className="opacity-60">{formatShortcut(bindingFor("new-folder")!)}</span></p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    className="size-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] active:bg-foreground/[0.09] transition-colors cursor-pointer"
                    onClick={() => createNote()}
                  >
                    <PlusIcon className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p className="flex items-center gap-2">New note<span className="opacity-60">{formatShortcut(bindingFor("new-note")!)}</span></p>
                </TooltipContent>
              </Tooltip>
            </>
          )}
        </div>
      </div>

      {/* A floating scrollbar, in the right padding: rows keep the same space on
          both sides, and don't move when folding starts or ends an overflow. */}
      <ScrollArea type="auto" viewportRef={scrollRef} className="min-h-0 flex-1" viewportClassName="px-1.5 pb-1">
        {isVaultsLoading ? (
          <FileTreeSkeleton />
        ) : sortedEntries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-2.5 py-8 text-center">
            <p className="text-xs text-muted-foreground">No notes yet</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => void createNote()}
            >
              <PlusIcon className="size-3.5" /> New note
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-0.5">
              {listed.map((entry) => (
                <FileTreeNode
                  key={entry.path}
                  entry={entry}
                  isDraggingId={dragState?.id ?? null}
                  dropTarget={dropTarget}
                  onMouseDown={handleMouseDown}
                />
              ))}
            </div>

            {dragState && (
              <div
                id="root-drop"
                className={cn(
                  "min-h-[32px] rounded-md transition-colors duration-100 mt-1 flex items-center justify-center",
                  dropTarget === "__root__" 
                    ? "bg-primary/10 ring-2 ring-primary/50" 
                    : "bg-transparent"
                )}
                style={{
                  border: dropTarget === "__root__" 
                    ? "1px dashed hsl(var(--primary))"
                    : "1px dashed transparent",
                }}
              >
                <span className={cn(
                  "text-xs",
                  dropTarget === "__root__" ? "text-primary" : "text-muted-foreground"
                )}>
                  {dragState ? "Move to root level" : ""}
                </span>
              </div>
            )}
          </>
        )}
      </ScrollArea>

      <DragGhost
        label={dragState?.name ?? ""}
        path={dragState?.id ?? ""}
        type={dragState?.type ?? "note"}
        pos={ghostPos}
      />
    </div>
  );
}
