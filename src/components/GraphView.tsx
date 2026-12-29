import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Command as CommandPrimitive } from "cmdk";
import { Maximize, Minus, Plus, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { HighlightedText } from "@/components/command-palette/HighlightedText";
import { KindIcon } from "@/components/KindIcon";
import { useStore } from "@/store";
import { baseName, dirName, isPdfPath } from "@/lib/paths";
import { DEFAULT_GRAPH_FILTERS, graphSession, projectNoteGraph, type GraphFilters, type NoteGraphSnapshot } from "@/lib/graph";
import { cn } from "@/lib/utils";
import { GraphCanvas, type GraphControls } from "@/components/graph/GraphCanvas";
import { GraphFilterFields } from "@/components/graph/GraphFilterFields";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";

/** Set into the page like the sidebar's active row, not lifted off it. Opaque, or the notes behind would show through. */
const insetClass = "rounded-lg bg-[color-mix(in_srgb,hsl(var(--foreground))_7%,hsl(var(--background)))] shadow-[inset_0_0_0_1px_hsl(var(--foreground)/0.04)]";
/** Over the canvas in dark mode, the menus' glass alone is as black as what is behind it, and a shadow hardly shows. */
const raisedClass = "dark:bg-muted/85!";
const controlClass = "press flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40";

export function GraphView({ root }: { root: string }) {
  const filesVersion = useStore((s) => s.filesVersion);
  const savedVersion = useStore((s) => s.savedVersion);
  const session = useMemo(() => graphSession(root), [root]);
  const [snapshot, setSnapshot] = useState<NoteGraphSnapshot | null>(() => session.snapshot ?? null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [filters, setFilters] = useState<GraphFilters>(() => session.filters);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [searchOpen, setSearchOpen] = useState(false);
  const controls = useRef<GraphControls>(null);
  const [picked, setPicked] = useState("");
  const loaded = useRef(!!session.snapshot);

  useEffect(() => {
    let cancelled = false;
    // The first load is immediate; later refreshes coalesce bursts of saves and file events.
    const timer = setTimeout(() => {
      invoke<NoteGraphSnapshot>("get_note_graph").then((data) => {
        if (cancelled) return;
        loaded.current = true;
        session.snapshot = data;
        setSnapshot(data);
        setError(null);
      }).catch((e: unknown) => {
        if (!cancelled) setError(String(e));
      });
    }, loaded.current ? 200 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [session, filesVersion, savedVersion, retry]);

  const projection = useMemo(() => snapshot ? projectNoteGraph(snapshot, filters, deferredQuery) : null, [snapshot, filters, deferredQuery]);
  const results = projection?.results ?? [];
  // The best match is picked until the arrow keys or the pointer move to another.
  const active = results.some((note) => note.path === picked) ? picked : results[0]?.path ?? "";

  function updateFilters(change: Partial<GraphFilters>) {
    const next = { ...filters, ...change };
    session.filters = next;
    setFilters(next);
  }

  /** Enter or a click focuses the note in the graph; with Ctrl/Cmd it opens. */
  function chooseNote(path: string, event: KeyboardEvent | MouseEvent) {
    if (event.metaKey || event.ctrlKey) void useStore.getState().openNote(path, "tab");
    else controls.current?.focus(path);
    setSearchOpen(false);
    setQuery("");
  }

  const filtering = !!filters.folder || !!filters.tag || !filters.showUnlinked || !filters.showPdfs;
  const empty = !!projection && projection.visible.size === 0;
  const pdfCount = useMemo(() => snapshot && projection ? snapshot.nodes.filter((note) => projection.visible.has(note.path) && isPdfPath(note.path)).length : 0, [snapshot, projection]);
  const noteCount = (projection?.visible.size ?? 0) - pdfCount;

  return (
    <section className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden" aria-label={`Graph of ${baseName(root)}`}>
      <h1 className="sr-only">Graph</h1>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {snapshot && projection ? (
          <>
            <GraphCanvas ref={controls} session={session} snapshot={snapshot} visible={projection.visible} matches={projection.matches} searching={!!deferredQuery.trim()} showLabels={filters.showLabels} />
            {empty && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background px-8 text-center">
              <KindIcon kind="graph" className="mb-2 size-7 text-muted-foreground/50" richClassName="size-10" />
              <p className="text-sm font-medium">{snapshot.nodes.length ? "No notes or PDFs match these filters" : "No notes or PDFs in this folder yet"}</p>
              <p className="max-w-xs text-[13px] text-muted-foreground">{snapshot.nodes.length ? "Choose another folder or tag to explore its connections." : "Add Markdown notes or PDFs and link them to see their connections here."}</p>
              {filtering && <Button variant="secondary" size="sm" className="mt-2" onClick={() => updateFilters(DEFAULT_GRAPH_FILTERS)}>Clear filters</Button>}
            </div>}
            <div className={cn("absolute right-3 bottom-3 flex flex-col gap-0.5 p-0.5", insetClass)}>
              <Tip label="Zoom in" side="left"><button type="button" aria-label="Zoom in" onClick={() => controls.current?.zoom("in")} className={controlClass} disabled={empty}><Plus className="size-4" /></button></Tip>
              <Tip label="Zoom out" side="left"><button type="button" aria-label="Zoom out" onClick={() => controls.current?.zoom("out")} className={controlClass} disabled={empty}><Minus className="size-4" /></button></Tip>
              <div className="mx-1.5 h-px bg-foreground/10" />
              <Tip label="Fit graph" side="left"><button type="button" aria-label="Fit graph" onClick={() => controls.current?.fit()} className={controlClass} disabled={empty}><Maximize className="size-3.5" /></button></Tip>
            </div>
            <p className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-2 text-xs text-muted-foreground">
              <span>{`${noteCount.toLocaleString()} ${noteCount === 1 ? "note" : "notes"}`}</span>
              {pdfCount > 0 && <><span aria-hidden className="h-3 w-px bg-foreground/15" /><span>{`${pdfCount.toLocaleString()} ${pdfCount === 1 ? "PDF" : "PDFs"}`}</span></>}
              <span aria-hidden className="h-3 w-px bg-foreground/15" />
              <span>{`${projection.connections.toLocaleString()} ${projection.connections === 1 ? "connection" : "connections"}`}</span>
              {snapshot.limited && <><span aria-hidden className="h-3 w-px bg-foreground/15" /><span>showing up to 20,000 notes</span></>}
              {!!snapshot.unreadable && <><span aria-hidden className="h-3 w-px bg-foreground/15" /><span>{`${snapshot.unreadable} unreadable`}</span></>}
            </p>
          </>
        ) : !error && <div role="status" className="absolute inset-0 flex items-center justify-center text-[13px] text-muted-foreground">Loading note connections…</div>}
      </div>
      <div className={cn("absolute top-3 right-3 z-20 flex w-[min(300px,calc(100%-24px))] items-center p-0.5 transition-shadow has-[input:focus]:shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.35)]", insetClass)}>
        <CommandPrimitive
          label="Search graph notes"
          shouldFilter={false}
          loop
          value={active}
          onValueChange={setPicked}
          className="flex min-w-0 flex-1 items-center"
          onFocus={() => setSearchOpen(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.stopPropagation();
              if (query) setQuery("");
              else (event.target as HTMLElement).blur();
            }
            if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") {
              event.preventDefault();
              if (query.trim() && active) chooseNote(active, event);
            }
          }}
        >
          <Search aria-hidden className="pointer-events-none ml-2 size-3.5 shrink-0 text-muted-foreground" />
          <CommandPrimitive.Input
            placeholder="Find a note or PDF…"
            value={query}
            onValueChange={(value) => { setQuery(value); setPicked(""); setSearchOpen(true); }}
            className="h-7 min-w-0 flex-1 bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground"
          />
          {query && <button type="button" aria-label="Clear graph search" onMouseDown={(event) => event.preventDefault()} onClick={() => setQuery("")} className={controlClass}><X className="size-3.5" /></button>}
          {searchOpen && query.trim() && projection && (
            <div
              className={cn("glass-menu absolute inset-x-0 top-full mt-1.5 overflow-hidden rounded-md text-popover-foreground shadow-(--elev-pop-xs)", raisedClass)}
              // Keep the focus in the field, or the list would close before the click lands.
              onMouseDown={(event) => event.preventDefault()}
            >
              <CommandPrimitive.List label="Matching notes" className="max-h-72 scroll-py-1 overflow-y-auto overscroll-contain p-1 [&::-webkit-scrollbar]:hidden">
                {results.length ? results.map((note) => (
                  <CommandPrimitive.Item
                    key={note.path}
                    value={note.path}
                    onClickCapture={(event) => chooseNote(note.path, event)}
                    className="flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-[13px] outline-hidden select-none transition-none data-[selected=true]:bg-foreground/[0.09]"
                  >
                    <KindIcon kind={isPdfPath(note.path) ? "pdf" : "note"} className="size-3.5 shrink-0 text-muted-foreground" richClassName="size-4" />
                    <span className="min-w-0 truncate"><HighlightedText text={note.title} query={deferredQuery} /></span>
                    {note.path.includes("/") && <span className="ml-auto max-w-[45%] shrink-0 truncate pl-2 text-xs text-muted-foreground">{dirName(note.path)}</span>}
                  </CommandPrimitive.Item>
                )) : <p className="px-2 py-4 text-center text-[13px] text-muted-foreground">No notes or PDFs match{filtering ? " these filters" : ""}.</p>}
              </CommandPrimitive.List>
            </div>
          )}
        </CommandPrimitive>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label={filtering ? "Graph filters, on" : "Graph filters"} className={cn(controlClass, "aria-expanded:bg-foreground/[0.08] aria-expanded:text-foreground", filtering && "bg-primary/15 text-primary hover:text-primary aria-expanded:bg-primary/15 aria-expanded:text-primary")}><SlidersHorizontal className="size-3.5" /></button>
          </PopoverTrigger>
          {/* Holds two surfaces side by side: glass inside glass couldn't blur the page behind it. */}
          <PopoverContent align="end" sideOffset={8} alignOffset={-2} aria-label="Graph filters" className="w-72 border-0 bg-transparent p-0 shadow-none!">
            <div className={cn("glass-menu rounded-md p-1.5 shadow-(--elev-pop-xs)", raisedClass)}>
              <GraphFilterFields notes={snapshot?.nodes ?? []} filters={filters} onChange={updateFilters} />
            </div>
            {/* Always there, so a plain transition can bring it in from the first frame and take it out again. */}
            <div
              data-shown={filtering || undefined}
              className="invisible absolute top-full right-0 mt-1.5 origin-top-right scale-[0.97] rounded-md bg-primary/12 opacity-0 shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.18)] backdrop-blur-md transition-[opacity,scale,visibility] duration-75 ease-(--ease-ui) data-shown:visible data-shown:scale-100 data-shown:opacity-100 data-shown:duration-100"
            >
              <button
                type="button"
                onClick={() => updateFilters(DEFAULT_GRAPH_FILTERS)}
                className="press flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <RotateCcw aria-hidden className="size-3" />Reset filters
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {error && <div role="alert" className={cn("absolute top-13 right-3 flex max-w-[calc(100%-24px)] items-center gap-3 py-1 pr-1 pl-3 text-xs text-muted-foreground", insetClass)}><span className="min-w-0 truncate">Couldn’t load the graph: {error}</span><button type="button" onClick={() => setRetry((n) => n + 1)} className="press shrink-0 rounded-md px-2 py-1 text-foreground outline-none hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/50">Retry</button></div>}
    </section>
  );
}
