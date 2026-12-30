import { useEffect, useRef } from "react";
import { FolderPlus, Plus } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { FolderCard } from "@/components/FolderCard";
import { NoteCard } from "@/components/NoteCard";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { useStore } from "@/store";
import { baseName, isPdfPath } from "@/lib/paths";
import { isListed, useShownEntries } from "@/lib/shownFiles";
import type { VaultEntry } from "@/types";

function NoteCardSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-4 rounded-lg border border-border bg-card/50">
      <Skeleton className="h-4 w-3/4 mb-1 bg-foreground/10" />
      <div className="flex gap-1 mb-1">
        <Skeleton className="h-3 w-10 bg-foreground/10" />
        <Skeleton className="h-3 w-10 bg-foreground/10" />
      </div>
      <Skeleton className="h-3 w-full bg-foreground/10" />
      <Skeleton className="h-3 w-5/6 bg-foreground/10" />
    </div>
  );
}

function FolderCardSkeleton() {
  const rich = useStore((state) => state.iconStyle === "rich");
  return (
    <div className="flex flex-col gap-1.5 text-left w-full rounded-lg p-3 bg-card border border-border">
      {rich && <Skeleton className="mb-1 h-13 w-14 rounded-md bg-foreground/10" />}
      <div className="flex items-center gap-2 mb-0.5">
        {!rich && <Skeleton className="h-4 w-4 shrink-0 rounded-[3px] bg-foreground/10" />}
        <Skeleton className="h-3 w-1/2 bg-foreground/10" />
      </div>
      <Skeleton className="h-2 w-16 mt-1 bg-foreground/10" />
    </div>
  );
}

/** The overview of one folder (`null` = the root). Each pane passes its own tab's: two can show side by side. */
export function HomeView({ folder: currentFolder }: { folder: string | null }) {
  const entries = useShownEntries();
  const allEntries = useStore((state) => state.entries);
  const showPdfs = useStore((state) => state.showPdfs);
  const rootName = useStore((state) => (state.target ? baseName(state.target.path) : "Home"));
  const folderNotes = useStore((state) => state.folderNotes[currentFolder ?? ""]);
  const isVaultLoading = useStore((state) => state.isVaultLoading);
  const isVaultLoaded = useStore((state) => state.isVaultLoaded);
  const loadAll = useStore((state) => state.loadAll);
  const createNote = useStore((state) => state.createNote);
  const openCreateFolder = useStore((state) => state.openCreateFolder);

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadAll();
  }, [loadAll, currentFolder]);

  // Pinned first, then by title.
  const cards = (folderNotes ?? []).filter((card) => isListed(card.path, showPdfs)).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || a.title.localeCompare(b.title));
  const notes = cards.filter((card) => !isPdfPath(card.path));
  const pdfs = cards.filter((card) => isPdfPath(card.path));
  const hasCards = cards.length > 0;
  const currentEntry = currentFolder
    ? findEntryByPath(entries, currentFolder)
    : null;
  const subFolders = (currentFolder
    ? currentEntry?.children.filter((e) => e.is_dir) || []
    : entries.filter((e) => e.is_dir)
  ).sort((a, b) => a.name.localeCompare(b.name));

  // Files the tree already knows about, for the skeletons and the empty state.
  const knownFiles = (currentFolder ? currentEntry?.children ?? [] : entries).filter((e) => !e.is_dir);
  const expectedNoteCount = knownFiles.filter((e) => !isPdfPath(e.path)).length;
  const allHere = currentFolder ? findEntryByPath(allEntries, currentFolder)?.children ?? [] : allEntries;
  const hiddenPdfs = showPdfs ? 0 : allHere.filter((e) => !e.is_dir && isPdfPath(e.path)).length;

  // Skeletons only while the folder is first read, or while notes the tree
  // already knows about load. Never for a folder known to be empty: that
  // would flash a "Notes" section that then vanishes.
  const shouldShowFolderSkeletons = isVaultLoading && subFolders.length === 0;
  const shouldShowNoteSkeletons =
    (isVaultLoading && !hasCards) ||
    (!folderNotes && expectedNoteCount > 0);
  const isEmpty = isVaultLoaded && !isVaultLoading && subFolders.length === 0 && knownFiles.length === 0 && !hasCards;

  return (
    <div className="flex flex-col flex-1 h-full w-full bg-background overflow-hidden relative">
      {/* Folder Header */}
      {currentFolder && (
        <div className="flex items-center justify-between h-10 shrink-0 select-none w-full bg-background">
          <div className="flex items-center pl-3 h-full min-w-0">
            <Breadcrumbs path={currentFolder} />
          </div>

          <div className="flex items-center gap-0.5 pr-3 h-full shrink-0">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    aria-label="New folder"
                    className="size-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] transition-colors cursor-pointer"
                    onClick={() => openCreateFolder(currentFolder)}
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
                    aria-label="New note"
                    className="size-7 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] transition-colors cursor-pointer"
                    onClick={() => void createNote(currentFolder)}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p className="flex items-center gap-2">New note<span className="opacity-60">{formatShortcut(bindingFor("new-note")!)}</span></p>
                </TooltipContent>
              </Tooltip>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div ref={containerRef} className="flex-1 overflow-auto w-full">
        <div className="px-4 py-10 max-w-6xl mx-auto w-full h-full flex flex-col">
          <div className="flex items-center justify-between mb-8">
            <div>
              <h1 className="text-3xl font-bold tracking-tight">
                {currentEntry ? currentEntry.name : rootName}
              </h1>
              {currentEntry && (
                <p className="text-sm text-muted-foreground mt-1">
                  {currentEntry.children.length} item
                  {currentEntry.children.length !== 1 ? "s" : ""}
                </p>
              )}
            </div>
          </div>

        {isEmpty && (
          <EmptyFolder
            hiddenPdfs={hiddenPdfs}
            onNewNote={() => void createNote(currentFolder ?? undefined)}
            onNewFolder={() => openCreateFolder(currentFolder ?? undefined)}
          />
        )}

        <div className="space-y-12">
          {/* Folders section */}
          {(shouldShowFolderSkeletons || subFolders.length > 0) && (
            <section>
              <SectionHeader label="Folders" />
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
                {shouldShowFolderSkeletons
                  ? [...Array(4)].map((_, i) => <FolderCardSkeleton key={i} />)
                  : subFolders.map((folder) => <FolderCard key={folder.path} folder={folder} />)}
              </div>
            </section>
          )}

          {/* Notes section */}
          {(shouldShowNoteSkeletons || notes.length > 0) && (
            <section>
              <SectionHeader label="Notes" />
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
                {shouldShowNoteSkeletons
                  ? [...Array(Math.min(6, !isVaultLoading ? expectedNoteCount : 6))].map((_, i) => <NoteCardSkeleton key={i} />)
                  : notes.map((card) => <NoteCard key={card.path} card={card} />)}
              </div>
            </section>
          )}

          {/* PDFs section */}
          {pdfs.length > 0 && (
            <section>
              <SectionHeader label="PDFs" />
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4">
                {pdfs.map((card) => <NoteCard key={card.path} card={card} />)}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
    </div>
  );
}

function findEntryByPath(
  entries: VaultEntry[],
  path: string,
): VaultEntry | null {
  for (const entry of entries) {
    if (entry.path === path) return entry;
    if (entry.children && entry.children.length > 0) {
      const found = findEntryByPath(entry.children, path);
      if (found) return found;
    }
  }
  return null;
}

/** A folder with nothing to list: say so, and offer to start a note. PDFs left out by the setting are mentioned, so they don't seem lost. */
function EmptyFolder({ hiddenPdfs, onNewNote, onNewFolder }: { hiddenPdfs: number; onNewNote: () => void; onNewFolder: () => void }) {
  const noteKey = bindingFor("new-note");
  const folderKey = bindingFor("new-folder");
  const setShowPdfs = useStore((state) => state.setShowPdfs);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 pb-16 text-center">
      <div className="space-y-1">
        <p className="text-base font-medium">This folder is empty</p>
        <p className="text-sm text-muted-foreground">Notes and folders you add here will show up here.</p>
        {hiddenPdfs > 0 && (
          <p className="text-sm text-muted-foreground">
            {hiddenPdfs === 1 ? "1 PDF is hidden." : `${hiddenPdfs} PDFs are hidden.`}{" "}
            <button type="button" onClick={() => setShowPdfs(true)} className="cursor-pointer rounded-sm text-foreground underline decoration-foreground/30 underline-offset-3 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
              Show PDFs
            </button>
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" onClick={onNewFolder}>
              <FolderPlus className="size-4" /> New folder
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">
            <p className="flex items-center gap-2">New folder{folderKey && <span className="opacity-60">{formatShortcut(folderKey)}</span>}</p>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button onClick={onNewNote}>
              <Plus className="size-4" /> New note
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">
            <p className="flex items-center gap-2">New note{noteKey && <span className="opacity-60">{formatShortcut(noteKey)}</span>}</p>
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

function SectionHeader({ label }: { label: string }) {
  return (
    <h2 className="text-[13px] font-medium text-muted-foreground mb-4">
      {label}
    </h2>
  );
}
