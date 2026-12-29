import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Tabs as TabsPrimitive } from "radix-ui";
import { X } from "lucide-react";
import { useStore } from "@/store";
import { MarqueeText } from "@/components/ui/marquee-text";
import { usePanelResize } from "@/hooks/usePanelResize";
import { PanelResizeHandle, PANEL_CARD } from "./PanelResizeHandle";

/** Space around the floating card, as for the table of contents; the drawer is this much wider than its card. */
export const REFERENCES_GUTTER = 12;

interface NoteRef {
  path: string;
  title: string;
}

/** The notes a command returns for `path`: none until it answers, or when it can't. */
function useNotes(command: string | null, path: string | undefined, version: unknown): NoteRef[] {
  const inFolder = useStore((s) => s.target?.kind === "folder");
  const root = useStore((s) => s.target?.path);
  const filesVersion = useStore((s) => s.filesVersion);
  // Glade's own saves (a link added in the other pane) do not bump filesVersion.
  const savedVersion = useStore((s) => s.savedVersion);
  const [notes, setNotes] = useState<NoteRef[]>([]);

  useEffect(() => {
    if (!inFolder || !path || !command) {
      setNotes([]);
      return;
    }
    let cancelled = false;
    // Saves come in bursts while typing; ask once they settle.
    const timer = setTimeout(() => {
      invoke<NoteRef[]>(command, { path })
        .then((r) => !cancelled && setNotes(r))
        .catch(() => !cancelled && setNotes([]));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [command, path, inFolder, root, version, filesVersion, savedVersion]);

  return notes;
}

export interface NoteLinks {
  /** Notes that link to this one. */
  referencedIn: NoteRef[];
  /** Notes this one links to. */
  linksTo: NoteRef[];
}

/** The note's links both ways, asked again when `version` (its last save) changes.
 *  PDFs are only link targets, so they skip the outgoing-links request. */
export function useNoteLinks(path: string | undefined, version: unknown, backlinksOnly = false): NoteLinks {
  const referencedIn = useNotes("get_backlinks", path, version);
  const linksTo = useNotes(backlinksOnly ? null : "get_outgoing_links", path, version);
  return { referencedIn, linksTo };
}

/** The panel header and toolbar tooltip: one direction has its own name; both are "Links". */
export function linksLabel({ referencedIn, linksTo }: NoteLinks): string {
  if (linksTo.length === 0 && referencedIn.length > 0) return "Backlinks";
  if (referencedIn.length === 0 && linksTo.length > 0) return "Links to";
  return "Links";
}

const folderOf = (p: string) => p.split("/").slice(0, -1).join("/");

function NoteList({ notes }: { notes: NoteRef[] }) {
  const selectNote = useStore((s) => s.selectNote);

  // Titles can repeat across folders; show the folder only to tell them apart.
  const titleCount = new Map<string, number>();
  for (const n of notes) titleCount.set(n.title, (titleCount.get(n.title) ?? 0) + 1);

  return (
    <ul className="space-y-px">
      {notes.map((n) => {
        const folder = (titleCount.get(n.title) ?? 0) > 1 ? folderOf(n.path) : "";
        return (
          <li key={n.path}>
            <button
              type="button"
              onClick={() => selectNote(n.path)}
              className="flex w-full min-w-0 cursor-pointer items-center rounded-lg px-2.5 py-[7px] text-left text-sm tracking-[-0.005em] text-sidebar-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/[0.09]"
            >
              {/* The folder scrolls with the title: a cut-off name fades, and slides into view on hover. */}
              <MarqueeText>
                {n.title}
                {folder && <span className="ml-2 text-xs text-muted-foreground">{folder}</span>}
              </MarqueeText>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

type LinksTab = "backlinks" | "links";

const tabClass = "flex h-full flex-1 cursor-pointer items-center justify-center rounded-md px-2 text-xs font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs disabled:cursor-default disabled:opacity-45 disabled:hover:text-muted-foreground";

/**
 * A card beside the note with the notes that link to it and the notes it links
 * to, one click from each. Looks like the table of contents card. Only shown
 * while there is something to list.
 */
export function ReferencesPanel({ links, onClose }: { links: NoteLinks; onClose: () => void }) {
  const { referencedIn, linksTo } = links;
  const width = useStore((s) => s.referencesWidth);
  const setWidth = useStore((s) => s.setReferencesWidth);
  const panelRef = useRef<HTMLDivElement>(null);
  const { isResizing, onPointerDown } = usePanelResize(width, setWidth, panelRef, REFERENCES_GUTTER);
  const [tab, setTab] = useState<LinksTab>(() => (referencedIn.length === 0 && linksTo.length > 0 ? "links" : "backlinks"));
  const title = linksLabel(links);
  const both = referencedIn.length > 0 && linksTo.length > 0;

  // Keep a non-empty side showing when links appear or disappear.
  useEffect(() => {
    if (tab === "backlinks" && referencedIn.length === 0 && linksTo.length > 0) setTab("links");
    else if (tab === "links" && linksTo.length === 0 && referencedIn.length > 0) setTab("backlinks");
  }, [tab, referencedIn.length, linksTo.length]);

  return (
    <div ref={panelRef} className="panel-drawer relative h-full shrink-0 select-none" style={{ width: width + REFERENCES_GUTTER }}>
      <PanelResizeHandle dragging={isResizing} onPointerDown={onPointerDown} />
      <div className={`flex h-full flex-col overflow-hidden border bg-sidebar shadow-sm ${PANEL_CARD}`}>
        <div className="flex h-9 shrink-0 items-center justify-between pl-4 pr-2">
          <span className="truncate text-[13px] font-medium tracking-[-0.005em] text-muted-foreground">{title}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title.toLowerCase()}`}
            className="press flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
        {both ? (
          <TabsPrimitive.Root value={tab} onValueChange={(next) => setTab(next as LinksTab)} className="flex min-h-0 flex-1 flex-col">
            <TabsPrimitive.List aria-label="Link direction" className="mx-2 mb-1.5 flex h-7 shrink-0 items-center gap-0.5 rounded-lg bg-foreground/[0.06] p-0.5">
              <TabsPrimitive.Trigger value="backlinks" className={tabClass}>Backlinks</TabsPrimitive.Trigger>
              <TabsPrimitive.Trigger value="links" className={tabClass}>Links to</TabsPrimitive.Trigger>
            </TabsPrimitive.List>
            <div className="flex-1 overflow-auto px-2 pb-2 overlay-scroll">
              <TabsPrimitive.Content value="backlinks" className="outline-none">
                <NoteList notes={referencedIn} />
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="links" className="outline-none">
                <NoteList notes={linksTo} />
              </TabsPrimitive.Content>
            </div>
          </TabsPrimitive.Root>
        ) : (
          <div className="flex-1 overflow-auto px-2 pb-2 overlay-scroll">
            <NoteList notes={referencedIn.length > 0 ? referencedIn : linksTo} />
          </div>
        )}
      </div>
    </div>
  );
}
