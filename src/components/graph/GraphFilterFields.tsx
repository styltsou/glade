import { useMemo, type ReactNode } from "react";
import { KindIcon } from "@/components/KindIcon";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { GraphFilters, GraphNote } from "@/lib/graph";
import { baseName } from "@/lib/paths";

/** Radix keeps "" for "nothing picked", and no folder or tag is called a space. */
const ALL = " ";

const rowClass = "flex min-h-8 items-center gap-2.5 rounded-sm px-2 text-[13px]";

/** Every folder that holds a note, its parents included, each right above what is in it. */
export function graphFolders(notes: GraphNote[]): string[] {
  const folders = new Set<string>();
  for (const note of notes) {
    const parts = note.path.split("/").slice(0, -1);
    for (; parts.length; parts.pop()) folders.add(parts.join("/"));
  }
  // By path segment: as plain text "Work notes" would land between "Work" and "Work/Plans".
  const key = (folder: string) => folder.replace(/\//g, "\0");
  return [...folders].sort((a, b) => (key(a) < key(b) ? -1 : 1));
}

/** What the graph shows: one folder, one tag, PDFs, unlinked notes, titles. */
export function GraphFilterFields({ notes, filters, onChange }: {
  notes: GraphNote[];
  filters: GraphFilters;
  onChange(change: Partial<GraphFilters>): void;
}) {
  const folders = useMemo(() => graphFolders(notes), [notes]);
  const tags = useMemo(() => [...new Set(notes.flatMap((note) => note.tags))].sort(), [notes]);

  return (
    <>
      <Picker label="Folder" all="All folders" value={filters.folder} disabled={!folders.length} onChange={(folder) => onChange({ folder })}>
        {folders.map((folder) => (
          <FolderItem key={folder} folder={folder} />
        ))}
      </Picker>
      <Picker label="Tag" all="All tags" value={filters.tag} disabled={!tags.length} onChange={(tag) => onChange({ tag })}>
        {tags.map((tag) => <SelectItem key={tag} value={tag} className="text-[13px]">{tag}</SelectItem>)}
      </Picker>
      <div className="mx-2 my-1.5 h-px bg-foreground/10" />
      <Check label="Show PDFs" checked={filters.showPdfs} onChange={(showPdfs) => onChange({ showPdfs })} />
      <Check label="Show unlinked notes" checked={filters.showUnlinked} onChange={(showUnlinked) => onChange({ showUnlinked })} />
      <Check label="Show labels" checked={filters.showLabels} onChange={(showLabels) => onChange({ showLabels })} />
    </>
  );
}

/** How far each level moves in: a line under the parent's icon, then this folder's own. */
const STEP = 18;

/** A folder in the list, with the sidebar's lines down from the folders it is in. */
function FolderItem({ folder }: { folder: string }) {
  const depth = folder.split("/").length - 1;
  return (
    <SelectItem value={folder} className="text-[13px]" style={{ paddingLeft: 8 + STEP * depth }}>
      {/* As tall as the row, so they run on from one row to the next. */}
      {Array.from({ length: depth }, (_, level) => (
        <span key={level} aria-hidden data-indent-line className="absolute inset-y-0 w-px bg-foreground/15" style={{ left: 15.5 + STEP * level }} />
      ))}
      <KindIcon kind="folder" className="size-3.5 shrink-0 text-muted-foreground" richClassName="size-4" />
      <span className="min-w-0 truncate">{baseName(folder)}</span>
    </SelectItem>
  );
}

function Picker({ label, all, value, disabled, onChange, children }: { label: string; all: string; value: string; disabled: boolean; onChange(value: string): void; children: ReactNode }) {
  return (
    <div className={rowClass}>
      <span className="w-12 shrink-0">{label}</span>
      <Select value={value || ALL} disabled={disabled && !value} onValueChange={(next) => onChange(next === ALL ? "" : next)}>
        <SelectTrigger size="sm" aria-label={`Filter graph by ${label.toLowerCase()}`} className="min-w-0 flex-1 border-transparent bg-foreground/[0.07] px-2.5 text-[13px] shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.04)] hover:!bg-foreground/[0.1] data-[size=sm]:h-7 data-[state=open]:!bg-foreground/[0.12] dark:hover:!bg-foreground/[0.1]">
          {/* Said here, not taken from the list: a folder needs its parents, and may be gone by now. */}
          <SelectValue><span className="truncate">{value || all}</span></SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" align="end" sideOffset={2} collisionPadding={8} className="max-h-72 max-w-72 shadow-(--elev-pop-xs)! dark:bg-accent/90!">
          <SelectItem value={ALL} className="text-[13px]">{all}</SelectItem>
          {!disabled && <SelectSeparator className="mx-1 bg-foreground/10" />}
          {children}
        </SelectContent>
      </Select>
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  return (
    <label className={`${rowClass} cursor-pointer transition-colors hover:bg-foreground/[0.06]`}>
      <Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      {label}
    </label>
  );
}
