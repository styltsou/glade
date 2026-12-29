import { AI_ENABLED } from "@/lib/features";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { KindIcon } from "@/components/KindIcon";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { SidebarToggleIcon } from "@/components/SidebarToggleIcon";
import { useStore } from "@/store";
import { useAssistant } from "@/store/assistant";
import { Tip, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PinnedSection } from "@/components/sidebar/PinnedSection";
import { TagsSection } from "@/components/sidebar/TagsSection";
import { FileTree } from "@/components/sidebar/FileTree";
import { GRIP_REACH } from "@/components/ResizeGrip";
import { WorkspaceMenu } from "@/components/WorkspaceMenu";
import { FRAME_GAP } from "@/lib/surfaces";
import { startSidebarResize } from "@/lib/sidebarResize";
import type { SidebarPreview } from "@/hooks/useSidebarPreview";

// The peek floats inside the pages, the frame's gap in from their top, left and
// bottom edges. Each edge is a 1px line, and the top one is pulled up into the
// tabs' last row.
const PEEK_WIDTH = 280;
const PEEK_TOP = 1 + FRAME_GAP;
const PEEK_INSET = FRAME_GAP + 1 + FRAME_GAP;

// ─── Main Sidebar ─────────────────────────────────────────────────────────────

export function Sidebar({ sidebarPreview }: { sidebarPreview: SidebarPreview }) {
  const right = useAssistant((s) => AI_ENABLED && s.layout === "chat-left");
  const loadVault = useStore((state) => state.loadVault);
  const openGraph = useStore((state) => state.openGraph);
  const loadTags = useStore((state) => state.loadTags);
  const rootPath = useStore((state) => state.target?.path);
  const loadHome = useStore((state) => state.loadAll);
  const loadSidebarState = useStore((state) => state.loadSidebarState);
  const sidebarCollapsed = useStore((state) => state.sidebarCollapsed);
  const sidebarWidth = useStore((state) => state.sidebarWidth);
  const setSidebarWidth = useStore((state) => state.setSidebarWidth);
  const [isResizing, setIsResizing] = useState(false);
  // Closing keeps the docked panel and wipes it away with the aside, in step with
  // the title bar and the page. It only takes the floating look once it is peeked,
  // so the close never shows that card.
  const [peeked, setPeeked] = useState(false);
  if (sidebarCollapsed && sidebarPreview.open && !peeked) setPeeked(true);
  if (!sidebarCollapsed && peeked) setPeeked(false);
  const floating = sidebarCollapsed && (peeked || sidebarPreview.open);
  const hidden = sidebarCollapsed && !sidebarPreview.open;
  // The peek stays while its menu is open: the open menu takes the pointer, which
  // would read as leaving the peek.
  const menuOpen = useRef(false);
  const leavePeek = (event: React.PointerEvent) => {
    if (!menuOpen.current) sidebarPreview.leave(event);
  };
  const onMenuOpenChange = (open: boolean) => {
    menuOpen.current = open;
    // Whatever was picked is done, and the pointer is usually elsewhere by now.
    if (!open && sidebarCollapsed) sidebarPreview.dismiss();
  };
  const stopResize = useRef<(() => void) | null>(null);
  useEffect(() => () => stopResize.current?.(), []);

  useEffect(() => {
    loadVault();
    loadTags();
    loadSidebarState();
  }, [loadVault, loadTags, loadSidebarState]);

  useEffect(() => {
    if (rootPath) {
      loadVault();
      loadHome();
    }
  }, [rootPath, loadVault, loadHome]);


  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || stopResize.current) return;
    e.preventDefault();
    setIsResizing(true);
    stopResize.current = startSidebarResize(e.currentTarget, e, sidebarWidth, (width) => {
      // Update both fallback widths before the temporary CSS width is removed.
      flushSync(() => setSidebarWidth(width));
    }, () => {
      stopResize.current = null;
      setIsResizing(false);
    }, { edge: right ? "right" : "left" });
  };

  return (
    <div className="relative z-10 h-full flex shrink-0">
      <aside
        style={{ width: sidebarCollapsed ? 0 : `var(--sidebar-live-width, ${sidebarWidth}px)` }}
        className={`relative h-full shrink-0 sidebar-motion ${sidebarCollapsed && !floating ? "overflow-hidden" : ""}`}
      >
        {sidebarCollapsed && sidebarPreview.open && (
          <div
            data-sidebar-preview-zone
            aria-hidden="true"
            onPointerEnter={sidebarPreview.enter}
            onPointerLeave={sidebarPreview.leave}
            // From under the toggle to the peek's right edge, so the pointer can come
            // straight down from the toggle.
            style={{ [right ? "right" : "left"]: FRAME_GAP, width: PEEK_INSET - FRAME_GAP + PEEK_WIDTH, height: PEEK_TOP }}
            className="absolute top-0 z-30"
          />
        )}
        <div
          data-sidebar-preview-zone
          data-sidebar-preview-panel
          onPointerEnter={sidebarPreview.enter}
          onPointerLeave={leavePeek}
          aria-hidden={hidden}
          style={{
            width: floating ? PEEK_WIDTH : `var(--sidebar-live-width, ${sidebarWidth}px)`,
            [right ? "right" : "left"]: floating ? PEEK_INSET : 0,
            top: floating ? PEEK_TOP : 0,
            bottom: floating ? PEEK_INSET : 0,
            visibility: hidden ? "hidden" : "visible",
            opacity: hidden ? 0 : 1,
            transform: hidden ? `translateX(${right ? 8 : -8}px)` : "translateX(0)",
            // Wiped away by the aside: it hides in one step once that is done.
            transitionDuration: hidden && !floating ? "0ms" : undefined,
            transitionDelay: !hidden ? "0ms" : floating ? "0ms, 0ms, 150ms" : "var(--dur-sidebar)",
            pointerEvents: hidden ? "none" : undefined,
          }}
          // While docking, both vertical edges move with the sidebar's width.
          className={`absolute z-30 flex flex-col overflow-hidden bg-sidebar pt-px ring-1 ring-inset select-none motion-reduce:transition-none [[data-resizing]_&]:transition-none ${sidebarCollapsed ? "transition-[opacity,transform,visibility] duration-150 ease-out" : "transition-[left,top,bottom,width,border-radius,box-shadow,opacity,transform,visibility] duration-(--dur-sidebar) ease-(--ease-ui)"} ${floating ? "rounded-lg ring-border/70 shadow-xl" : "rounded-none ring-transparent"}`}
        >
          <PinnedSection />
          <div className="flex-1 overflow-hidden flex flex-col">
            <FileTree />
          </div>
          <TagsSection />
          {/* Here while collapsed too: the peek shows it, and goes once it's used. */}
          <div className="flex shrink-0 items-center gap-0.5 px-1.5 pb-1.5 pt-1">
            <WorkspaceMenu
              folder
              placement="sidebar"
              className="min-w-0"
              onOpenChange={onMenuOpenChange}
            />
            <Tip label="Open graph" side="top">
              <button type="button" aria-label="Open graph" onClick={() => { openGraph(); sidebarPreview.dismiss(); }} className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                <KindIcon kind="graph" className="size-4" />
              </button>
            </Tip>
          </div>
        </div>
      </aside>

      {/* The invisible grab area straddles the page's border. */}
      {!sidebarCollapsed && (
        <SidebarResizeHandle right={right} dragging={isResizing} onPointerDown={handlePointerDown} />
      )}
    </div>
  );
}

/** Follow the pointer vertically while keeping the tooltip anchored to the seam horizontally. */
function SidebarResizeHandle({ right, dragging, onPointerDown }: {
  right: boolean;
  dragging: boolean;
  onPointerDown: React.PointerEventHandler<HTMLDivElement>;
}) {
  const reach = GRIP_REACH;
  const [pointerY, setPointerY] = useState(0);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const openTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(openTimer.current), []);

  const closeTooltip = () => {
    window.clearTimeout(openTimer.current);
    setTooltipOpen(false);
  };
  const trackPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setPointerY(event.clientY - rect.top);
  };

  return (
    <Tooltip open={tooltipOpen && !dragging} onOpenChange={setTooltipOpen}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        onPointerDown={(event) => {
          closeTooltip();
          onPointerDown(event);
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === "touch" || dragging) return;
          trackPointer(event);
          window.clearTimeout(openTimer.current);
          openTimer.current = window.setTimeout(() => setTooltipOpen(true), 100);
        }}
        onPointerMove={trackPointer}
        onPointerLeave={closeTooltip}
        className="sidebar-resize-handle absolute top-0 z-40 cursor-ew-resize touch-none"
        style={{ [right ? "left" : "right"]: -reach / 2, bottom: FRAME_GAP, width: reach }}
      >
        <TooltipTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute size-px"
            style={{ left: reach / 2, top: pointerY }}
          />
        </TooltipTrigger>
      </div>
      <TooltipContent
        side={right ? "left" : "right"}
        align="center"
        sideOffset={16}
        updatePositionStrategy="always"
        className="block space-y-0.5 text-center"
      >
        <div>
          <span className="font-semibold">Drag</span>
          <span className="text-background/75"> to resize</span>
        </div>
        <div>
          <span className="font-semibold">{formatShortcut(bindingFor("toggle-sidebar")!)}</span>
          <span className="text-background/75"> to collapse</span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

// ─── Collapse toggle shown when sidebar is collapsed ─────────────────────────

export function SidebarCollapseToggle() {
  const sidebarCollapsed = useStore((state) => state.sidebarCollapsed);
  const toggleSidebarCollapsed = useStore((state) => state.toggleSidebarCollapsed);
  if (!sidebarCollapsed) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          onClick={toggleSidebarCollapsed}
          className="absolute left-0 top-1/2 -translate-y-1/2 z-10 p-1.5 bg-sidebar border border-border border-l-0 text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors duration-100 cursor-pointer"
        >
          <SidebarToggleIcon expanded={!sidebarCollapsed} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">
        <p className="flex items-center gap-2">Expand sidebar<span className="opacity-60">{formatShortcut(bindingFor("toggle-sidebar")!)}</span></p>
      </TooltipContent>
    </Tooltip>
  );
}
