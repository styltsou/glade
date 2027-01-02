import { useMemo, useState } from "react";
import { Check, ChevronDown, FileText, LoaderCircle, Plus } from "lucide-react";
import { sortEntries } from "@/components/sidebar/file-tree-helpers";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { selectTriggerClass } from "@/components/ui/select";
import { templatePath } from "@/lib/dailyNotes";
import { baseName, isPdfPath, splitExtension } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import type { VaultEntry } from "@/types";

/** More rows than this take long to draw, and nobody reads them. */
const MOST = 200;
const notePaths = (entries: VaultEntry[]): string[] =>
  sortEntries(entries).flatMap((entry) => (entry.is_dir ? notePaths(entry.children) : isPdfPath(entry.path) ? [] : [entry.path]));
const inTemplates = (path: string) => /(^|\/)templates?\//i.test(path);
const errorText = (e: unknown) => String(e).replace(/^(Error|Invalid path|Not found): /, "");

/** A note to use as the template, "" for none, or a new one made right there. Notes in a `templates` folder come first. */
export function TemplatePicker({ value, onPick, onMade, className, ...trigger }: {
  value: string;
  onPick: (path: string) => void;
  /** A new one was made and picked. */
  onMade?: (path: string) => void;
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (path: string) => {
    setOpen(false);
    onPick(path);
  };
  return (
    // Modal, or a dialog around it keeps the wheel from scrolling the list.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" {...trigger} className={cn(selectTriggerClass, "min-w-0", className)}>
          <span className={cn("truncate", !value && "text-muted-foreground")}>{value ? splitExtension(baseName(value)).stem : "None"}</span>
          <ChevronDown aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent data-menu="" align="end" collisionPadding={8} className="w-(--radix-popover-trigger-width) min-w-72 overflow-hidden p-0">
        <TemplateList value={value} onPick={pick} onMade={onMade} />
      </PopoverContent>
    </Popover>
  );
}

function TemplateList({ value, onPick, onMade }: { value: string; onPick: (path: string) => void; onMade?: (path: string) => void }) {
  const entries = useStore((s) => s.entries);
  const notes = useMemo(() => {
    const all = notePaths(entries);
    return [...all.filter(inTemplates), ...all.filter((path) => !inTemplates(path))];
  }, [entries]);
  const current = value && templatePath(value);
  const [typed, setTyped] = useState("");
  const [active, setActive] = useState(`/${current}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const wanted = typed.trim().toLowerCase();
  const found = wanted ? notes.filter((path) => path.toLowerCase().includes(wanted)) : notes;
  const shown = found.slice(0, MOST);
  // The one that is set is always there to see.
  if (!wanted && current && !shown.includes(current)) shown.unshift(current);

  const make = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path = await useStore.getState().makeTemplate();
      onPick(path);
      onMade?.(path);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Command
      label="Templates"
      shouldFilter={false}
      value={active}
      onValueChange={setActive}
      className="h-auto max-h-[min(22rem,var(--radix-popover-content-available-height))] bg-transparent"
    >
      <CommandInput value={typed} onValueChange={setTyped} placeholder="Find a note" />
      <CommandList className="h-auto min-h-0 flex-1 p-1">
        {!wanted && (
          <CommandItem value="/" onSelect={() => onPick("")} className="h-8 py-0">
            <span className="flex-1">None</span>
            {!value && <Check aria-label="Chosen" />}
          </CommandItem>
        )}
        {shown.map((path) => (
          <CommandItem key={path} value={`/${path}`} onSelect={() => onPick(path === current ? value : path)} className="h-8 py-0">
            <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="max-w-[70%] shrink-0 truncate">{splitExtension(baseName(path)).stem}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{notes.includes(path) ? path.split("/").slice(0, -1).join("/") : "Not found"}</span>
            {path === current && <Check aria-label="Chosen" />}
          </CommandItem>
        ))}
        {found.length > MOST && <p className="px-2 py-1.5 text-xs text-muted-foreground">Type to find the other notes.</p>}
        {wanted && found.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No notes found</p>}
      </CommandList>
      <div className="border-t border-foreground/10 p-1">
        <button
          type="button"
          disabled={busy}
          onClick={() => void make()}
          // Enter in the list would pick its row instead.
          onKeyDown={(event) => { if (event.key === "Enter") event.stopPropagation(); }}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {busy ? <LoaderCircle className="size-4 motion-safe:animate-spin" /> : <Plus className="size-4" />} New template
        </button>
        {error && <p role="alert" className="px-2 py-1 text-xs break-words text-destructive">{error}</p>}
      </div>
    </Command>
  );
}
