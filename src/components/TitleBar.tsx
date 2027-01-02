import { useEffect, useState } from "react";
import { ShortcutText } from "@/components/ui/kbd";
import { bindingFor, formatShortcut, isLinux } from "@/lib/keybindings";
import { cn } from "@/lib/utils";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowLeft, ArrowRight, Minus, Square, X, Maximize2 } from "lucide-react";
import { SidebarToggleIcon } from "@/components/SidebarToggleIcon";
import { useStore } from "@/store";
import { MainMenu } from "@/components/MainMenu";
import { TabStrip } from "@/components/TabStrip";
import { baseName } from "@/lib/paths";
import { useNoteLabel } from "@/lib/noteLabel";
import { historyTarget, type View } from "@/lib/tabs";
import { FRAME_GAP, useSidebarVisible } from "@/lib/surfaces";
import { Tip } from "@/components/ui/tooltip";
import type { SidebarPreview } from "@/hooks/useSidebarPreview";
import { useAssistant } from "@/store/assistant";
import { AI_ENABLED } from "@/lib/features";

const appWindow = getCurrentWindow();

export function TitleBar({ sidebarPreview }: { sidebarPreview: SidebarPreview }) {
  const assistantOpen = useAssistant((s) => s.open);
  const chatLeft = useAssistant((s) => AI_ENABLED && s.layout === "chat-left");
  const [isMaximized, setIsMaximized] = useState(false);
  const target = useStore((state) => state.target);
  const homeOpen = useStore((state) => state.homeOpen);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const sidebarCollapsed = useStore((state) => state.sidebarCollapsed);
  const toggleSidebarCollapsed = useStore((state) => state.toggleSidebarCollapsed);
  const back = useStore((s) => historyTarget(s.tabsState, "back")?.view ?? null);
  const forward = useStore((s) => historyTarget(s.tabsState, "forward")?.view ?? null);
  const goBack = useStore((s) => s.goBack);
  const goForward = useStore((s) => s.goForward);
  const noteCache = useStore((s) => s.noteCache);
  const labelOf = useNoteLabel();

  useEffect(() => {
    const checkMaximized = async () => {
      setIsMaximized(await appWindow.isMaximized());
    };
    checkMaximized();

    const unlisten = appWindow.onResized(async () => {
      setIsMaximized(await appWindow.isMaximized());
    });

    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const folderOpen = target?.kind === "folder" && !homeOpen;
  // Back and Forward, for whatever is open (a folder, or a single file).
  const navOpen = !!target && !homeOpen;
  /** A place in history, as the tooltips name it. */
  const nameOf = (view: View) => {
    if (view.path !== null) return labelOf(view.path, noteCache[view.path]?.title);
    return baseName(view.folder ?? target?.path ?? "");
  };
  const sidebarVisible = useSidebarVisible();
  // The left section is as wide as the sidebar when it is open, and just fits its
  // buttons when it is closed. Both widths are plain pixels so CSS can transition
  // between them in step with the sidebar itself.
  // It ends at its last button: the tab strip keeps the same gap before its first tab
  // as between its last tab and the + button. So: padding 6, then buttons of 32, 2
  // apart: the main menu, the sidebar toggle with a folder open, and the two arrows
  // with anything open.
  const buttons = 1 + (folderOpen && !chatLeft ? 1 : 0) + (navOpen ? 2 : 0);
  const collapsedWidth = 6 + buttons * 32 + (buttons - 1) * 2;
  const leftWidth = sidebarVisible && !chatLeft ? `var(--sidebar-live-width, ${sidebarWidth}px)` : collapsedWidth;
  const paneOffset = sidebarVisible && !chatLeft ? 0 : FRAME_GAP - collapsedWidth;

  // The window's buttons lie over the strip's end. A panel open on that side is wider than
  // they are, and the strip already stops short of it. Mirrored, the sidebar toggle is there too.
  const controlsWidth = 148 + (folderOpen && chatLeft ? 36 : 0);
  const trailingInset = (chatLeft ? sidebarVisible : assistantOpen) ? 0 : controlsWidth - FRAME_GAP;

  const handleMinimize = () => appWindow.minimize();
  const handleMaximize = () => appWindow.toggleMaximize();
  const handleClose = () => appWindow.close();
  const handleDragStart = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    // Menus and popups are portaled, but React still bubbles their events here.
    if (!e.currentTarget.contains(target)) return;
    if (e.button !== 0 || target.closest("button, [data-no-drag]")) return;
    e.preventDefault();
    if (e.detail === 2) appWindow.toggleMaximize();
    else appWindow.startDragging();
  };

  useEffect(() => {
    document.documentElement.dataset.maximized = String(isMaximized);
  }, [isMaximized]);

  const iconButton =
    "press flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground active:bg-foreground/[0.12]";
  const navButton = `${iconButton} shrink-0 disabled:pointer-events-none disabled:opacity-35`;

  return (
    <div
      className="app-titlebar relative z-[1] flex h-(--titlebar-height) shrink-0 items-center select-none"
      onMouseDown={handleDragStart}
    >
      {/* Stops 1px short, so the pages' top edge shows in the last row. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bottom-px -z-10 bg-sidebar" />
      {folderOpen && chatLeft && sidebarCollapsed && sidebarPreview.open && <div
        data-sidebar-preview-zone aria-hidden="true"
        onPointerEnter={sidebarPreview.enter} onPointerLeave={sidebarPreview.leave}
        className="absolute right-1 top-8 z-30 h-2 w-72"
      />}
      <div
        style={{ width: leftWidth }}
        // With the sidebar open, the arrows go to its right end, as far from the first
        // tab as the + button is from the last one (which starts at the sidebar's edge).
        className={`sidebar-motion flex h-full shrink-0 items-center gap-0.5 overflow-hidden pl-1.5 ${sidebarVisible ? "pr-1" : "pr-0"}`}
      >
      {/* First, so it stays put whatever is open. It takes the peek's place. */}
      <MainMenu className={`${iconButton} shrink-0`} onOpenChange={(open) => { if (open) sidebarPreview.dismiss(); }} />
      {/* Sidebar toggle */}
      {folderOpen && !chatLeft && <Tip label={<span className="flex items-center gap-2">Toggle sidebar<span className="opacity-60">{formatShortcut(bindingFor("toggle-sidebar")!)}</span></span>}><button
        onClick={() => { sidebarPreview.dismiss(); toggleSidebarCollapsed(); }}
        data-sidebar-preview-zone
        onPointerEnter={sidebarPreview.enter}
        onPointerLeave={sidebarPreview.leave}
        aria-label="Toggle sidebar"
        aria-expanded={!sidebarCollapsed}
        className={`${iconButton} shrink-0`}
      >
        <SidebarToggleIcon expanded={!sidebarCollapsed} />
      </button></Tip>}
      {navOpen && (
        <div className={`flex shrink-0 items-center gap-0.5 ${sidebarVisible ? "ml-auto" : ""}`}>
          <Tip label={<ShortcutLabel text={back ? `Back to ${nameOf(back)}` : "Back"} command="go-back" />}>
            <button onClick={goBack} disabled={!back} aria-label="Back" className={navButton}>
              <ArrowLeft className="h-4 w-4" />
            </button>
          </Tip>
          <Tip label={<ShortcutLabel text={forward ? `Forward to ${nameOf(forward)}` : "Forward"} command="go-forward" />}>
            <button onClick={goForward} disabled={!forward} aria-label="Forward" className={navButton}>
              <ArrowRight className="h-4 w-4" />
            </button>
          </Tip>
        </div>
      )}
      </div>
      {target && !homeOpen ? <TabStrip trailingInset={trailingInset} paneOffset={paneOffset} /> : <div className="h-full flex-1" />}
      <div className="absolute right-1 top-0 flex h-full items-center">

      <div className="flex shrink-0 items-center gap-1">
        {folderOpen && chatLeft && <Tip label={<span className="flex items-center gap-2">Toggle sidebar<span className="opacity-60">{formatShortcut(bindingFor("toggle-sidebar")!)}</span></span>}><button
          onClick={() => { sidebarPreview.dismiss(); toggleSidebarCollapsed(); }}
          data-sidebar-preview-zone onPointerEnter={sidebarPreview.enter} onPointerLeave={sidebarPreview.leave}
          aria-label="Toggle sidebar" aria-expanded={!sidebarCollapsed} className={iconButton}
        ><span className="inline-flex -scale-x-100"><SidebarToggleIcon expanded={!sidebarCollapsed} /></span></button></Tip>}
        {AI_ENABLED && navOpen && <Tip label={<span className="flex items-center gap-2">Toggle assistant<span className="opacity-60">{formatShortcut(bindingFor("toggle-assistant")!)}</span></span>}><button onClick={() => useAssistant.getState().toggle()} aria-label="Toggle assistant" aria-expanded={assistantOpen} className={iconButton}><span className="inline-flex -scale-x-100"><SidebarToggleIcon expanded={assistantOpen} /></span></button></Tip>}
        {/* Window controls: these keep working while a modal is open. */}
        <div data-window-controls className="flex shrink-0 items-center gap-1">
          <Tip label="Minimize"><button onClick={handleMinimize} aria-label="Minimize" className={ROUND ? roundButton : iconButton}>
            <ControlFace><Minus className={ROUND ? "size-3.5" : "size-4"} /></ControlFace>
          </button></Tip>
          <Tip label={isMaximized ? "Restore" : "Maximize"}><button
            onClick={handleMaximize}
            aria-label={isMaximized ? "Restore" : "Maximize"}
            className={ROUND ? roundButton : iconButton}
          >
            <ControlFace>{isMaximized ? <Square className={ROUND ? "size-2.5" : "size-3"} /> : <Maximize2 className={ROUND ? "size-3" : "size-3.5"} />}</ControlFace>
          </button></Tip>
          <Tip label="Close" align="end"><button
            onClick={handleClose}
            aria-label="Close"
            className={ROUND ? roundButton : "press flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive hover:text-white"}
          >
            <ControlFace danger><X className={ROUND ? "size-3.5" : "size-4"} /></ControlFace>
          </button></Tip>
        </div>
      </div>
      </div>
    </div>
  );
}

/** On Linux the window's buttons are round and always filled a little, as in GNOME's own windows. */
const ROUND = isLinux();
/** As large to click as the others: only the circle in it is smaller. */
const roundButton = "press group/control flex size-8 items-center justify-center rounded-full text-foreground/75 transition-colors hover:text-foreground";

function ControlFace({ danger, children }: { danger?: boolean; children: React.ReactNode }) {
  if (!ROUND) return children;
  return (
    <span className={cn(
      "flex size-6 items-center justify-center rounded-full bg-foreground/[0.08] transition-colors",
      danger
        ? "group-hover/control:bg-destructive group-hover/control:text-white group-active/control:bg-destructive/85"
        : "group-hover/control:bg-foreground/[0.14] group-active/control:bg-foreground/[0.2]",
    )}>
      {children}
    </span>
  );
}

/** A tooltip's text with its shortcut beside it, dimmed. */
function ShortcutLabel({ text, command }: { text: string; command: "go-back" | "go-forward" }) {
  const binding = bindingFor(command);
  return (
    <span className="flex items-center gap-2">
      {text}
      {binding && <span className="opacity-60"><ShortcutText shortcut={binding} /></span>}
    </span>
  );
}
