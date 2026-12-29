import { useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Maximize, Minus, Plus, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { KindIcon } from "@/components/KindIcon";
import { useStore } from "@/store";
import { baseName } from "@/lib/paths";
import { DEFAULT_GRAPH_FILTERS, graphSession, projectNoteGraph, type GraphFilters, type NoteGraphSnapshot } from "@/lib/graph";
import { GraphCanvas, type GraphControls } from "@/components/graph/GraphCanvas";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";

const controlClass = "press flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-40";
const panelClass = "rounded-lg border border-border/60 bg-background/90 shadow-sm backdrop-blur-sm";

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
  const searchBox = useRef<HTMLDivElement>(null);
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
  const options = useMemo(() => {
    const folders = new Set<string>();
    const tags = new Set<string>();
    for (const note of snapshot?.nodes ?? []) {
      const parts = note.path.split("/");
      parts.pop();
      while (parts.length) { folders.add(parts.join("/")); parts.pop(); }
      note.tags.forEach((tag) => tags.add(tag));
    }
    return { folders: [...folders].sort(), tags: [...tags].sort() };
  }, [snapshot]);

  function updateFilters(change: Partial<GraphFilters>) {
    const next = { ...filters, ...change };
    session.filters = next;
    setFilters(next);
  }

  /** Enter focuses the note in the graph; Ctrl/Cmd+Enter (or click) opens it. */
  function chooseNote(path: string, event: KeyboardEvent | MouseEvent) {
    if (event.metaKey || event.ctrlKey) void useStore.getState().openNote(path, "tab");
    else controls.current?.focus(path);
    setSearchOpen(false);
    setQuery("");
  }

  const filtering = !!filters.folder || !!filters.tag || !filters.showUnlinked;
  const empty = !!projection && projection.visible.size === 0;

  return (
    <section className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden" aria-label={`Graph of ${baseName(root)}`}>
      <h1 className="sr-only">Graph</h1>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {snapshot && projection ? (
          <>
            <GraphCanvas ref={controls} session={session} snapshot={snapshot} visible={projection.visible} matches={projection.matches} searching={!!deferredQuery.trim()} showLabels={filters.showLabels} />
            {empty && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background px-8 text-center">
              <KindIcon kind="graph" className="mb-2 size-7 text-muted-foreground/50" richClassName="size-10" />
              <p className="text-sm font-medium">{snapshot.nodes.length ? "No notes match these filters" : "No notes in this folder yet"}</p>
              <p className="max-w-xs text-[13px] text-muted-foreground">{snapshot.nodes.length ? "Choose another folder or tag to explore its connections." : "Add Markdown notes and link them to see their connections here."}</p>
              {filtering && <button type="button" onClick={() => updateFilters(DEFAULT_GRAPH_FILTERS)} className="mt-2 rounded-md bg-muted px-3 py-1.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring">Clear filters</button>}
            </div>}
            <div className={`absolute bottom-3 right-3 flex flex-col gap-0.5 p-0.5 ${panelClass}`}>
              <Tip label="Zoom in" side="left"><button type="button" aria-label="Zoom in" onClick={() => controls.current?.zoom("in")} className={controlClass} disabled={empty}><Plus className="size-4" /></button></Tip>
              <Tip label="Zoom out" side="left"><button type="button" aria-label="Zoom out" onClick={() => controls.current?.zoom("out")} className={controlClass} disabled={empty}><Minus className="size-4" /></button></Tip>
              <div className="mx-1 h-px bg-border/60" />
              <Tip label="Fit graph" side="left"><button type="button" aria-label="Fit graph" onClick={() => controls.current?.fit()} className={controlClass} disabled={empty}><Maximize className="size-3.5" /></button></Tip>
            </div>
            <p className="pointer-events-none absolute bottom-3 left-4 flex items-center gap-2 text-xs text-muted-foreground">
              <span>{`${projection.visible.size.toLocaleString()} ${projection.visible.size === 1 ? "note" : "notes"}`}</span>
              <span aria-hidden className="h-3 w-px bg-foreground/15" />
              <span>{`${projection.connections.toLocaleString()} ${projection.connections === 1 ? "connection" : "connections"}`}</span>
              {snapshot.limited && <><span aria-hidden className="h-3 w-px bg-foreground/15" /><span>showing up to 20,000 notes</span></>}
              {!!snapshot.unreadable && <><span aria-hidden className="h-3 w-px bg-foreground/15" /><span>{`${snapshot.unreadable} unreadable`}</span></>}
            </p>
          </>
        ) : !error && <div role="status" className="absolute inset-0 flex items-center justify-center text-[13px] text-muted-foreground">Loading note connections…</div>}
      </div>
      <div className={`absolute right-3 top-3 flex w-[min(280px,calc(100%-24px))] items-center gap-0.5 p-0.5 ${panelClass}`}>
        <div ref={searchBox} className="relative min-w-0 flex-1" onFocus={() => setSearchOpen(true)} onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false);
        }} onKeyDown={(event) => {
          if (event.key === "Escape") { setQuery(""); setSearchOpen(false); event.stopPropagation(); }
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const items = [...(searchBox.current?.querySelectorAll<HTMLElement>("input, [data-graph-result]") ?? [])];
          const index = items.indexOf(document.activeElement as HTMLElement);
          const next = event.key === "ArrowDown" ? index + 1 : index - 1;
          if (items[next]) { event.preventDefault(); items[next].focus(); }
        }}>
          <Search aria-hidden className="pointer-events-none absolute left-2 top-[7px] size-3.5 text-muted-foreground" />
          <input aria-label="Search graph notes" placeholder="Find a note…" value={query} onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); }} onKeyDown={(event) => {
            if (event.key === "Enter" && projection?.results[0]) { event.preventDefault(); chooseNote(projection.results[0].path, event); }
          }} className="h-7 w-full rounded-md bg-transparent pl-7 pr-7 text-[13px] outline-none placeholder:text-muted-foreground" />
          {query && <button type="button" aria-label="Clear graph search" onClick={() => setQuery("")} className="absolute right-0 top-0 flex size-7 items-center justify-center rounded-md text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3" /></button>}
          {searchOpen && query.trim() && projection && (
            <div className="absolute -left-0.5 top-9 z-20 max-h-72 w-[calc(100%+40px)] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg" aria-label="Matching notes">
              {projection.results.length ? projection.results.map((result) => (
                <button type="button" data-graph-result key={result.path} onClick={(event) => chooseNote(result.path, event)} onKeyDown={(event) => {
                  if (event.key === "Enter") { event.preventDefault(); chooseNote(result.path, event); }
                }} className="block w-full rounded-md px-3 py-2 text-left outline-none hover:bg-muted focus-visible:bg-muted">
                  <span className="block truncate text-[13px] font-medium">{result.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{result.path}</span>
                </button>
              )) : <p className="p-3 text-[13px] text-muted-foreground">No notes match{filtering ? " these filters" : ""}.</p>}
            </div>
          )}
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Graph filters" className={`${controlClass} ${filtering ? "bg-muted text-foreground" : ""}`}><SlidersHorizontal className="size-4" /></button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-4 p-4">
            <h2 className="text-[13px] font-medium">Graph filters</h2>
            <label className="block space-y-1.5 text-xs text-muted-foreground">Folder
              <select aria-label="Filter graph by folder" value={filters.folder} onChange={(e) => updateFilters({ folder: e.target.value })} className="h-8 w-full rounded-md border border-border bg-background px-2 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <option value="">All folders</option>
                {options.folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}
              </select>
            </label>
            <label className="block space-y-1.5 text-xs text-muted-foreground">Tag
              <select aria-label="Filter graph by tag" value={filters.tag} onChange={(e) => updateFilters({ tag: e.target.value })} className="h-8 w-full rounded-md border border-border bg-background px-2 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <option value="">All tags</option>
                {options.tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
              </select>
            </label>
            <label className="flex items-center justify-between gap-3 text-[13px]">Show unlinked notes<input type="checkbox" checked={filters.showUnlinked} onChange={(e) => updateFilters({ showUnlinked: e.target.checked })} className="size-3.5 accent-foreground" /></label>
            <label className="flex items-center justify-between gap-3 text-[13px]">Show labels<input type="checkbox" checked={filters.showLabels} onChange={(e) => updateFilters({ showLabels: e.target.checked })} className="size-3.5 accent-foreground" /></label>
            {filtering && <button type="button" onClick={() => updateFilters(DEFAULT_GRAPH_FILTERS)} className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><RotateCcw className="size-3" />Reset filters</button>}
          </PopoverContent>
        </Popover>
      </div>
      {error && <div role="alert" className={`absolute right-3 top-14 flex max-w-[calc(100%-24px)] items-center gap-3 px-3 py-1.5 text-xs text-muted-foreground ${panelClass}`}><span className="min-w-0 truncate">Couldn’t load the graph: {error}</span><button type="button" onClick={() => setRetry((n) => n + 1)} className="shrink-0 rounded px-2 py-1 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">Retry</button></div>}
    </section>
  );
}
