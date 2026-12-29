import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { registerPdfReader } from "@/lib/pdfContext";
import { PageView } from "@embedpdf/react/page-view";
import { useOutline, useOutlineState } from "@embedpdf/react/outline";
import { RenderLayer } from "@embedpdf/react/render";
import { usePageList } from "@embedpdf/react/runtime";
import { useSearch, useSearchEvent, useSearchState } from "@embedpdf/react/search";
import { HANDLE_HEAD, useSelection, useSelectionEvent, useSelectionState } from "@embedpdf/react/selection";
import { useStage, useStageEvent, useStageState } from "@embedpdf/react/stage";
import { PDFViewer, Panel, Region, ToolbarItem, useCommand, type ViewerConfig } from "@embedpdf/viewer-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronLeft, ChevronRight, Copy, GalleryVerticalEnd, Link2, Search, CaseSensitive, ChevronDown, ChevronUp, SquarePaddingHorizontal, TextSearch, WholeWord, X } from "lucide-react";
import { useStore } from "@/store";
import { baseName, dirName } from "@/lib/paths";
import { isAbsolutePath } from "@/lib/links";
import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import { Tip } from "@/components/ui/tooltip";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { SectionRail } from "@/components/SectionRail";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PdfLoading } from "@/components/PdfLoading";
import { ReferencesPanel, useNoteLinks } from "@/components/editor/ReferencesPanel";
import { cachedPdf, pdfPlace, rememberPdf, rememberPdfPlace, sameBytes } from "@/lib/pdfCache";
import { pdfEngine } from "@/lib/pdfEngine";

/**
 * What a viewer opens: the bytes as the engine's own open input, under an id
 * no other open shares. The engine refuses a second document under an id
 * already open (or still closing), and the viewer would otherwise use the
 * file's name, so the same PDF in two panes, or a quick switch away and back,
 * would fail on a shared engine. The viewer passes a byte view to the engine
 * as a copy, so the cached bytes stay whole for the next open.
 */
type OpenBytes = { kind: "bytes"; id: string; bytes: Uint8Array };
let opens = 0;

type ViewerHandle = Parameters<NonNullable<ViewerConfig["onReady"]>>[0];

const THUMBNAILS_PANEL = "glade-thumbnails";
/** The width of a page thumbnail: the drawer's width less its padding. */
const THUMB_WIDTH = 176;

/** What the viewer's Mod+F command gets: this viewer instance's find bar opener. */
type FindAppState = { openFind: () => void };

/** Px between the selected text and its bubble: the note bubble's 8, past the
 *  knob a selection grip has beyond the first and last lines. */
const BUBBLE_GAP = HANDLE_HEAD + 8;
/** The least room kept between the bubble and the view's edges. */
const BUBBLE_EDGE = 8;

const viewerConfig: ViewerConfig = {
  readOnly: true,
  features: { "documents.open": false, "documents.tabs": false, comments: false },
  // Mod+F opens our find bar instead of the library's search drawer.
  commands: [{ id: "search:find", run: ({ appState }) => (appState as FindAppState | undefined)?.openFind() }],
  plugins: {
    // Open fitted to the width but never past 100% (the "automatic" mode, as
    // in Adobe's reader): a narrow pane fits the page, a wide or full-screen
    // one shows it at its own size, centered, rather than blown up. The Fit
    // width button still fills the pane. A quiet gutter around the page;
    // matches land where a browser's find bar puts them. Page moves (keys, buttons,
    // thumbnails) jump rather than glide, as in a browser's PDF viewer: a
    // glide on every key press lags the hand and a long jump scrolls through
    // half-drawn pages.
    stage: { zoom: { mode: "automatic" }, padding: 16, gap: 12, scrollBehavior: "instant" },
    search: { reveal: { align: { y: 0.35 } } },
    // Raw bitmaps: the local engine's fast path, with no PNG encode and no
    // round trip through its encoder worker for every page and tile.
    render: { format: "bmp" },
  },
  // The note viewer's layout: breadcrumbs on the left, controls on the right.
  // Everything else (document menu, view menu, pan/pointer tools, comments,
  // search, the floating pager, the zoom widget) is editing chrome this
  // read-only viewer doesn't need; search is the find bar's, zoom is the
  // scroll wheel's or fit-width's.
  layout: (layout) =>
    layout
      .tabs("never")
      .remove(
        ["menu:document", "panel:thumbnails", "menu:view", "zoom", "tool:pan", "tool:pointer", "panel:comments", "panel:search"],
        { from: "main" },
      )
      .add({ custom: "glade-breadcrumbs" }, { to: "main", section: "start" })
      .add({ custom: "glade-controls" }, { to: "main", section: "end" })
      // Our own thumbnails panel: a drawer beside the pages at every size, on
      // the right like the notes view's contents and links panels.
      .addPanel(THUMBNAILS_PANEL, { side: "end", present: "dock", width: 224, title: "Thumbnails" })
      .removeBar("pager")
      // Our own selection bubble (SelectionBubble) replaces the library's.
      .removeBar("selection"),
};

/** A toolbar button in the app's action style, with our own icons. */
function ToolButton({ label, onClick, disabled, active, children }: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "press flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4",
          active && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary",
        )}
      >
        {children}
      </button>
    </Tip>
  );
}

function ViewerBreadcrumbs({ path }: { path: string }) {
  // dirName gives "/" for a file at the root; let Breadcrumbs use the open folder then.
  const parent = dirName(path);
  return <Breadcrumbs path={parent === "/" ? null : parent} file={path} />;
}

/** The toolbar's controls, right-aligned as in the note viewer: page
 *  navigation, fit-width, links and the pages drawer toggle. */
function ViewerControls({ onOpenChange, onClosing, linksOpen, hasLinks, onToggleLinks }: {
  onOpenChange: (open: boolean) => void;
  onClosing: () => void;
  linksOpen: boolean;
  hasLinks: boolean;
  onToggleLinks: () => void;
}) {
  const page = useStageState((s) => s.currentPageIndex + 1);
  const count = useStageState((s) => s.pageCount);
  const previous = useCommand("page:previous");
  const next = useCommand("page:next");
  const goTo = useCommand("page:go-to");
  const fitWidth = useCommand("zoom:fit-width");
  const sidebar = useCommand(`panel:${THUMBNAILS_PANEL}`);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => onOpenChange(sidebar.active), [sidebar.active, onOpenChange]);

  // Close after the slide-out, so the drawer doesn't vanish mid-gesture.
  const toggleSidebar = () => {
    if (!sidebar.active) {
      void sidebar.run();
      return;
    }
    if (closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void sidebar.run();
      return;
    }
    setClosing(true);
    onClosing();
    setTimeout(() => {
      void sidebar.run();
      setClosing(false);
    }, 160);
  };

  return (
    <div className="flex items-center gap-1">
      {previous.visible && (
        <>
          <ToolButton label="Previous page" onClick={() => previous.run()} disabled={!previous.enabled}>
            <ChevronLeft />
          </ToolButton>
          <button
            type="button"
            onClick={() => goTo.run()}
            disabled={!goTo.enabled}
            aria-label={`Page ${page} of ${count}. Go to page`}
            className="press h-7 min-w-14 cursor-pointer rounded-md px-1.5 text-xs tabular-nums text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            {page} / {count}
          </button>
          <ToolButton label="Next page" onClick={() => next.run()} disabled={!next.enabled}>
            <ChevronRight />
          </ToolButton>
        </>
      )}
      <ToolButton label="Fit width" onClick={() => fitWidth.run()} disabled={!fitWidth.enabled}>
        <SquarePaddingHorizontal />
      </ToolButton>
      <ToolButton label="Backlinks" active={linksOpen} onClick={onToggleLinks} disabled={!hasLinks}>
        <Link2 />
      </ToolButton>
      <ToolButton label="Pages" active={sidebar.active} onClick={toggleSidebar}>
        <GalleryVerticalEnd />
      </ToolButton>
    </div>
  );
}

/** One page thumbnail; its page picture mounts once it scrolls near the list. */
function PageThumb({ page, index, current, onPick }: {
  page: ReturnType<typeof usePageList>[number];
  index: number;
  current: boolean;
  onPick: () => void;
}) {
  const host = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (near || !element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: "300px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  const turned = page.rotation % 180 !== 0;
  const ratio = turned
    ? `${page.size.height} / ${page.size.width}`
    : `${page.size.width} / ${page.size.height}`;

  return (
    <button
      ref={host}
      type="button"
      onClick={onPick}
      aria-label={`Page ${index + 1}`}
      aria-current={current ? "page" : undefined}
      data-thumb={index}
      className={cn(
        "group flex w-fit shrink-0 cursor-pointer flex-col items-center gap-1.5 rounded-xl p-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
        current ? "bg-primary/[0.15]" : "hover:bg-foreground/[0.06]",
      )}
    >
      <span
        className="block w-44 overflow-hidden rounded-md bg-white shadow-[0_1px_2px_rgb(0_0_0/0.08),0_1px_1px_rgb(0_0_0/0.04)]"
        style={{ aspectRatio: ratio }}
      >
        {near && (
          <PageView page={page.ref} width={THUMB_WIDTH}>
            <RenderLayer thumbnail />
          </PageView>
        )}
      </span>
      <span className={cn("pb-0.5 text-[11px] leading-none tabular-nums", current ? "text-foreground" : "text-muted-foreground")}>
        {index + 1}
      </span>
    </button>
  );
}

/** Our pages drawer: a card in the app's panel style holding only the page
 *  previews. Numbered thumbnails explain themselves, and the toolbar toggle
 *  opens and closes it, so it has no title header. */
function Sidebar() {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-border bg-sidebar shadow-sm">
      <PageList />
    </div>
  );
}

function PageList() {
  const pages = usePageList();
  const stage = useStage();
  const current = useStageState((s) => s.currentPageIndex);
  const list = useRef<HTMLElement>(null);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-thumb="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  return (
    <nav ref={list} aria-label="Page thumbnails" className="overlay-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
      {pages.map((page, index) => (
        <PageThumb
          key={page.ref.objectNumber}
          page={page}
          index={index}
          current={index === current}
          onPick={() => stage.goToPage(index)}
        />
      ))}
    </nav>
  );
}

/**
 * The outline as a rail at the page edge, reusing the note view's preview rail
 * (same place, marks, hover scale, outline card and keyboard behavior), on a
 * glass tab at the pane's edge because a page can pass under it.
 */
function OutlineRail() {
  const outline = useOutline();
  const rows = useOutlineState((s) => s.rows);
  const current = useOutlineState((s) => s.current);

  useEffect(() => {
    void outline.ensureLoaded().catch(() => {});
  }, [outline]);

  if (rows.length < 2) return null;

  const sections = rows.map((row) => ({
    id: `${row.item.ref.objectNumber}`,
    label: row.item.title,
    // A note's title is its H1, so its sections are H2 and H3 marks: top-level
    // entries take the H2 length and nested ones the H3, as in the notes rail.
    level: Math.min(row.depth + 2, 3),
  }));
  const activeId = current ? `${current.objectNumber}` : "";

  return (
    <SectionRail
      glass
      sections={sections}
      activeId={activeId}
      visibleIds={new Set(activeId ? [activeId] : [])}
      onSelect={(index) => {
        const row = rows[index];
        if (row) outline.activate(row.item.ref);
      }}
      ariaLabel="Document outline"
      outlineLabel="Document outline"
      // Where the notes rail sits: at the pane's edge (the tab's padding puts
      // the marks 6px in), centered in the pages area below the toolbar. Its
      // own compositing layer and the notes rail's z-index keep it above a
      // page fitted to width, whose rendered tiles are layers of their own
      // (WebKit can paint those over a positioned element that has none).
      className="absolute top-[calc(50%+20px)] left-0 z-[60] -translate-y-1/2 will-change-transform"
    />
  );
}

type ViewState = ReturnType<ReturnType<typeof useStage>["getViewState"]>;

/** How far Up and Down scroll the pages: a browser's arrow-key step. */
const ARROW_STEP = 40;

const isTyping = (element: Element) =>
  element instanceof HTMLElement &&
  (element.isContentEditable || element.tagName === "INPUT" || element.tagName === "TEXTAREA" || element.tagName === "SELECT");

/** The viewer's own focus root, inside its shadow root: the element its page
 *  keys (Left/Right, Home/End, Mod+F) listen on. */
export function viewerFocusRoot(viewer: HTMLElement | null): HTMLElement | null {
  return viewer?.shadowRoot?.querySelector<HTMLElement>("[data-epdf-focus-root]") ?? null;
}

/**
 * Whether a PDF that just opened may take the keyboard from `active`, so its
 * page keys work at once. Not from a field being typed in, a dialog or menu,
 * or a tab strip being walked with the keyboard (its arrows move between
 * tabs); a tab or file clicked with the mouse hands over.
 */
export function mayTakeFocus(active: Element | null): boolean {
  if (!active || active === document.body || active === document.documentElement) return true;
  if (isTyping(active)) return false;
  if (active.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return false;
  if (active.closest('[role="tablist"]') && active.matches(":focus-visible")) return false;
  return true;
}

/**
 * Up and Down scroll the pages a step, as in a browser. Left and Right are the
 * viewer's own page keys. At fit-width a page is taller than the pane, so
 * jumping a whole page on Down would skip the rest of the one being read.
 * Only keys pressed on the pages or the viewer's own chrome count, not ones
 * in our slotted parts (the find bar, thumbnails, outline rail, toolbar).
 */
function ArrowScroll({ viewer }: { viewer: RefObject<HTMLElement | null> }) {
  const stage = useStage();
  useEffect(() => {
    const host = viewer.current;
    if (!host) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const origin = event.composedPath()[0];
      if (!(origin instanceof Element) || origin.getRootNode() !== host.shadowRoot || isTyping(origin)) return;
      event.preventDefault();
      stage.scrollBy({ top: event.key === "ArrowDown" ? ARROW_STEP : -ARROW_STEP });
    };
    host.addEventListener("keydown", onKeyDown);
    return () => host.removeEventListener("keydown", onKeyDown);
  }, [stage, viewer]);
  return null;
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * Where the selection bubble goes, in the stage viewport's coordinates: above
 * the selected text, centered on it, like the note bubble; below when there's
 * no room above; kept inside the view. Null when the text is out of view.
 */
export function bubblePlace(text: Box, bubble: { width: number; height: number }, view: { width: number; height: number }) {
  if (text.y + text.height < 0 || text.y > view.height || text.x + text.width < 0 || text.x > view.width) return null;
  const clamp = (value: number, max: number) => Math.max(BUBBLE_EDGE, Math.min(value, max - BUBBLE_EDGE));
  let top = text.y - BUBBLE_GAP - bubble.height;
  if (top < BUBBLE_EDGE) top = text.y + text.height + BUBBLE_GAP;
  return {
    left: clamp(text.x + text.width / 2 - bubble.width / 2, view.width - bubble.width),
    top: clamp(top, view.height - bubble.height),
  };
}

/** Selected text as a find query: one line, as a browser's find bar takes it. */
export const findQueryOf = (text: string) => text.replace(/\s+/g, " ").trim();

/** A labelled action in the selection bubble, in the note bubble's style. */
function BubbleAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-sm font-medium outline-none transition-colors select-none hover:bg-foreground/[0.06] active:bg-foreground/[0.09] focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      {children}
      {label}
    </button>
  );
}

/**
 * Glade's bubble over selected text, in place of the library's: the note
 * bubble's glass card with labelled actions, Copy and Find. It shows once the
 * selection settles (not mid-drag) and follows the text as the view scrolls
 * and zooms, hiding while the text is out of view.
 */
function SelectionBubble({ viewer, onFind }: { viewer: RefObject<HTMLElement | null>; onFind: () => void }) {
  const selection = useSelection();
  const stage = useStage();
  const settled = useSelectionState((s) => s.hasSelection && !s.isSelecting);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useStageEvent((s) => s.onCameraChanged, redraw);
  useStageEvent((s) => s.onViewportChanged, redraw);
  useSelectionEvent((s) => s.onChanged, redraw);
  const card = useRef<HTMLDivElement>(null);

  // Placed after each render, once the card has a size: the stage viewport
  // starts below the viewer's toolbar, and the card is positioned in the pane.
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    const anchor = selection.getAnchor();
    const text = anchor && stage.pageRectToViewport(anchor.page, anchor.bounds);
    const place = text && bubblePlace(text, { width: element.offsetWidth, height: element.offsetHeight }, stage.getViewportSize());
    const toolbar = viewer.current?.shadowRoot?.querySelector<HTMLElement>('[part~="toolbar-main"]');
    element.style.visibility = place ? "visible" : "hidden";
    if (!place) return;
    element.style.transform = `translate(${place.left}px, ${place.top + (toolbar?.offsetHeight ?? 0)}px)`;
  });

  if (!settled) return null;

  const copy = async () => {
    const range = selection.getRange();
    const text = await selection.readText().catch(() => "");
    if (!text) return;
    await writeText(text).catch(() => navigator.clipboard?.writeText(text));
    // As the library's copy does: done with this selection, unless it changed meanwhile.
    const now = selection.getRange();
    const same = (x: typeof now, y: typeof now) => !!x && !!y && x.start.page === y.start.page && x.start.index === y.start.index && x.end.page === y.end.page && x.end.index === y.end.index;
    if (same(now, range)) selection.clear();
  };

  return (
    <div
      ref={card}
      role="toolbar"
      aria-label="Selected text"
      // Hidden until placed, so it never flashes at the corner.
      style={{ visibility: "hidden" }}
      className="pdf-selection-bubble glass-bubble absolute top-0 left-0 z-50 flex items-center gap-0.5 rounded-md p-0.5 shadow-[var(--elev-pop)]"
    >
      <BubbleAction label="Copy" onClick={() => void copy()}><Copy /></BubbleAction>
      <BubbleAction label="Find" onClick={onFind}><TextSearch /></BubbleAction>
    </div>
  );
}

/**
 * Keeps this tab's place in the document across tab switches, which unmount
 * the viewer: the view state (page, the spot on it, zoom) is saved as the
 * reader moves and applied once the reopened document has pages. `onPlaced`
 * tells the viewer it may lift its loading cover, so the restored page shows
 * without a jump from page 1.
 */
export function RememberPlace({ placeKey, onPlaced }: { placeKey: string; onPlaced: () => void }) {
  const stage = useStage();
  const pages = useStageState((s) => s.pageCount);
  const placed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const save = useCallback(() => {
    if (!placed.current) return;
    try {
      rememberPdfPlace(placeKey, stage.getViewState());
    } catch {
      // No document (closing, or not open yet): keep the last place saved.
    }
  }, [placeKey, stage]);

  useEffect(() => {
    if (placed.current || pages === 0) return;
    const saved = pdfPlace<ViewState>(placeKey);
    // After the stage's own first placement, so the saved place wins.
    const frame = requestAnimationFrame(() => {
      if (saved) {
        try {
          stage.applyViewState(saved);
        } catch {
          // A place the document no longer fits (it changed): start fresh.
        }
      }
      placed.current = true;
      onPlaced();
    });
    return () => cancelAnimationFrame(frame);
  }, [pages, placeKey, stage, onPlaced]);

  // Wheel scrolling moves the camera without a motion to end, so saving
  // follows the camera, settling first.
  useStageEvent((s) => s.onCameraChanged, () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 150);
  });
  // Before the viewer's DOM goes, while the stage still answers.
  useLayoutEffect(() => () => {
    clearTimeout(timer.current);
    save();
  }, [save]);

  return null;
}

/**
 * A classic find bar over the pages, opened with Mod+F: search as you type,
 * match count, previous/next, match case and whole word, Escape to close.
 */
/** `request` counts the times find was asked for, so asking again while it's
 *  open takes the new selection. */
function FindBar({ open, request, onClose }: { open: boolean; request: number; onClose: () => void }) {
  const search = useSearch();
  const selection = useSelection();
  const status = useSearchState((s) => s.status);
  const hits = useSearchState((s) => s.hitCount);
  const active = useSearchState((s) => s.activeHitIndex);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);

  // Like a browser's find bar, it opens on the selected text, if any, which
  // it then replaces (the matches show instead).
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    if (!selection.hasSelection()) return;
    let current = true;
    selection.readText().then((text) => {
      const query = findQueryOf(text);
      if (!current || !query) return;
      setQuery(query);
      selection.clear();
      requestAnimationFrame(() => input.current?.select());
    }, () => {});
    return () => { current = false; };
  }, [open, request, selection]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      if (!query) search.clear();
      else void search.search({ text: query, matchCase, wholeWord }).catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [open, query, matchCase, wholeWord, search]);

  // Like a browser's find bar: a finished search brings its first match into view.
  useSearchEvent((s) => s.onCompleted, () => {
    if (open && search.getHitCount() > 0) search.revealActiveHit();
  });

  const close = () => {
    onClose();
    search.clear();
  };
  const step = (direction: 1 | -1) => {
    if (!hits) return;
    if (direction > 0) search.nextHit();
    else search.previousHit();
  };

  if (!open) return null;
  const counter = !query
    ? null
    : hits > 0
      ? `${active + 1} / ${hits}`
      : status === "searching"
        ? "…"
        : "No results";

  return (
    <div
      role="search"
      aria-label="Find in document"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
      className="absolute top-11 right-2 z-30 flex w-[22rem] max-w-[calc(100%-1rem)] items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-[var(--elev-md)]"
    >
      <Search aria-hidden className="ml-1 size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={input}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          }
        }}
        placeholder="Find in document"
        aria-label="Find in document"
        className="h-6 w-40 min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
      />
      <span className={cn("min-w-14 shrink-0 text-center text-xs tabular-nums text-muted-foreground", status === "error" && "text-destructive")}>
        {counter}
      </span>
      <ToolButton label="Previous match" onClick={() => step(-1)} disabled={!hits}>
        <ChevronUp />
      </ToolButton>
      <ToolButton label="Next match" onClick={() => step(1)} disabled={!hits}>
        <ChevronDown />
      </ToolButton>
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <ToolButton label="Match case" active={matchCase} onClick={() => setMatchCase((value) => !value)}>
        <CaseSensitive />
      </ToolButton>
      <ToolButton label="Whole word" active={wholeWord} onClick={() => setWholeWord((value) => !value)}>
        <WholeWord />
      </ToolButton>
      <ToolButton label="Close" onClick={close}>
        <X />
      </ToolButton>
    </div>
  );
}

/** EmbedPDF owns rendering, navigation, zoom, search and text selection. */
/** `tabId` names the tab showing the PDF, whose place in it is kept across switches.
 *  `focused` says its pane has the keyboard (always, without a split). */
/** Lets the chat attach this PDF with the page in view and the selected text. */
function ChatReader({ path }: { path: string }) {
  const selection = useSelection();
  const index = useStageState((s) => s.currentPageIndex);
  const pages = useStageState((s) => s.pageCount);
  // Read when a message is sent, not on every render.
  const live = useRef({ selection, page: 0, pages: 0 });
  live.current = { selection, page: index + 1, pages };

  useEffect(() => registerPdfReader({
    path,
    place: () => (live.current.pages ? { page: live.current.page, pages: live.current.pages } : null),
    selected: () => (live.current.selection.hasSelection() ? live.current.selection.readText() : Promise.resolve("")),
  }), [path]);

  return null;
}

export function PdfViewer({ path, tabId = "", focused = true }: { path: string; tabId?: string; focused?: boolean }) {
  const mode = useStore((s) => s.resolvedMode);
  const target = useStore((s) => s.target);
  const entries = useStore((s) => s.entries);
  const pollExternal = useStore((s) => s.pollExternal);
  const externalPath = isAbsolutePath(path) ? path : `${target?.path ?? ""}/${path}`;
  const revision = useStore((s) => s.externalChanges[externalPath]?.seq ?? 0);
  const modified = findEntryByPath(entries, path)?.modified ?? null;
  const stamp = `${modified ?? ""}:${revision}`;
  const [bytes, setBytes] = useState<Uint8Array | null>(() => cachedPdf(externalPath, stamp));
  const shown = useRef({ key: externalPath, bytes });
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const links = useNoteLinks(path, stamp, true);
  const hasLinks = links.referencedIn.length > 0;
  const isReferencesOpen = useStore((s) => s.referencesOpen[path] ?? false);
  const toggleReferences = useStore((s) => s.toggleReferences);
  const handleToggleReferences = useCallback(() => toggleReferences(path), [toggleReferences, path]);
  const reduceMotion = useReducedMotion();
  // Glade's loading state covers the viewer until its document has opened (or
  // locked, or failed, which the viewer shows itself), so there is one.
  const [openStatus, setOpenStatus] = useState("loading");
  const placeKey = `${tabId}:${externalPath}`;
  // With a place to return to, the cover also waits until it is applied.
  const [placed, setPlaced] = useState(() => pdfPlace(placeKey) === null);
  const markPlaced = useCallback(() => setPlaced(true), []);
  const stopWatching = useRef<(() => void) | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findRequest, setFindRequest] = useState(0);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [thumbnailsClosing, setThumbnailsClosing] = useState(false);
  useEffect(() => {
    if (!thumbnailsOpen) setThumbnailsClosing(false);
  }, [thumbnailsOpen]);
  // Per viewer instance, so Mod+F in one split pane doesn't open find in another.
  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindRequest((n) => n + 1);
  }, []);
  const findAppState = useMemo<FindAppState>(() => ({ openFind }), [openFind]);
  const viewerElement = useRef<HTMLElement | null>(null);
  const keepViewerElement = useCallback((element: HTMLElement | null) => { viewerElement.current = element; }, []);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  // The page keys listen inside the viewer, so it takes the keyboard as its
  // document opens (in the pane that has it), and they work without a click.
  useEffect(() => {
    if (openStatus !== "ready" || !focusedRef.current || !mayTakeFocus(document.activeElement)) return;
    viewerFocusRoot(viewerElement.current)?.focus({ preventScroll: true });
  }, [openStatus]);

  useEffect(() => pdfEngine().warmup(), []);

  useEffect(() => {
    let current = true;
    const known = cachedPdf(externalPath, stamp);
    const show = (next: Uint8Array | null) => {
      shown.current = { key: externalPath, bytes: next };
      setBytes(next);
    };
    if (shown.current.key !== externalPath) show(known);
    else if (known && known !== shown.current.bytes) show(known);
    // A folder file's timestamp says when it changed. A loose file has none,
    // so it is read again, and its bytes replace what's open only if they differ.
    if (known && modified !== null) return;
    invoke<ArrayBuffer>("read_pdf", { path }).then(
      (buffer) => {
        if (!current) return;
        const next = new Uint8Array(buffer);
        const open = shown.current.key === externalPath ? shown.current.bytes : null;
        // An unchanged file keeps the open document: no reopen, no flash.
        const kept = open && sameBytes(open, next) ? open : next;
        rememberPdf(externalPath, stamp, kept);
        setError(null);
        if (kept !== open) show(kept);
      },
      (reason) => {
        if (!current) return;
        setOpenStatus("loading");
        setError(String(reason));
      },
    );
    return () => { current = false; };
  }, [path, externalPath, stamp, modified, reload]);

  const src = useMemo<OpenBytes | null>(
    () => (bytes ? { kind: "bytes", id: `${baseName(path)}#${++opens}`, bytes } : null),
    [bytes, path],
  );

  // Watches only until the first document opens; the viewer's own teardown
  // drops the watch if it unmounts first.
  const watchOpening = useCallback((viewer: ViewerHandle) => {
    stopWatching.current?.();
    stopWatching.current = null;
    let done = false;
    const stop = viewer.watch(
      () => viewer.documents.getActive()?.status ?? "loading",
      (status) => {
        if (status === "loading") return;
        done = true;
        setOpenStatus(status);
        stopWatching.current?.();
        stopWatching.current = null;
      },
      { immediate: true },
    );
    // With `immediate`, a document already open has stopped it before `stop` existed.
    if (done) stop();
    else stopWatching.current = stop;
  }, []);

  useEffect(() => {
    // Folder polling refreshes entry timestamps; a loose PDF has no tree entry.
    if (!pollExternal || target?.kind !== "file") return;
    const refresh = () => {
      if (document.visibilityState !== "hidden") setReload((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pollExternal, target?.kind]);

  return (
    <section aria-label={`PDF viewer: ${baseName(path)}`} data-thumbnails-open={thumbnailsOpen ? "" : undefined} data-thumbnails-closing={thumbnailsClosing ? "" : undefined} className="pdf-viewer relative flex min-h-0 flex-1 overflow-hidden">
      <div className="relative flex min-h-0 flex-1 flex-col">
        {error ? (
          <div role="alert" className="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center">
            <p className="text-sm font-medium">Couldn’t open {baseName(path)}</p>
            <p className="break-words text-xs text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>Try again</Button>
          </div>
        ) : (
          <>
            {/* Mounted before the bytes arrive, so the viewer starts up while the
                file is read; it opens the document when `src` comes. */}
            <PDFViewer
              {...viewerConfig}
              engine={pdfEngine()}
              onReady={watchOpening}
              elementRef={keepViewerElement}
              appState={findAppState}
              // The engine's open input under our own id (see OpenBytes): the
              // element opens it as it is, though the local door's type names
              // only URLs, files and bytes.
              src={src as unknown as ViewerConfig["src"]}
              theme={mode}
              style={{ flex: 1, minHeight: 0 }}
            >
              <Region name="header">
                <RememberPlace placeKey={placeKey} onPlaced={markPlaced} />
                <FindBar open={findOpen} request={findRequest} onClose={() => setFindOpen(false)} />
                <OutlineRail />
                <ArrowScroll viewer={viewerElement} />
                <ChatReader path={path} />
                <SelectionBubble viewer={viewerElement} onFind={openFind} />
              </Region>
              <Panel id={THUMBNAILS_PANEL}><Sidebar /></Panel>
              <ToolbarItem id="glade-breadcrumbs"><ViewerBreadcrumbs path={path} /></ToolbarItem>
              <ToolbarItem id="glade-controls">
                <ViewerControls
                  onOpenChange={setThumbnailsOpen}
                  onClosing={() => setThumbnailsClosing(true)}
                  linksOpen={isReferencesOpen && hasLinks}
                  hasLinks={hasLinks}
                  onToggleLinks={handleToggleReferences}
                />
              </ToolbarItem>
            </PDFViewer>
            {(openStatus === "loading" || (openStatus === "ready" && !placed)) && <PdfLoading className="absolute inset-0 z-40" />}
          </>
        )}
      </div>
      {/* PDFs are only link targets, so their links drawer has backlinks alone, without direction tabs. */}
      <AnimatePresence initial={false}>
        {isReferencesOpen && hasLinks && (
          <motion.div
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: "auto", opacity: 1, transition: { duration: reduceMotion ? 0.12 : 0.24, ease: [0.32, 0.72, 0, 1] } }}
            exit={{ width: 0, opacity: 0, transition: { duration: reduceMotion ? 0.1 : 0.16, ease: [0.32, 0.72, 0, 1] } }}
            className="flex shrink-0 justify-end overflow-hidden"
          >
            <ReferencesPanel links={links} onClose={handleToggleReferences} />
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
