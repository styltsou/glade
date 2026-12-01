import { lazy, Suspense, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { MIN_ASSISTANT_WIDTH, maxAssistantWidth, useAssistant, useAssistantWidth } from "@/store/assistant";
import { useStore } from "@/store";
import { startSidebarResize } from "@/lib/sidebarResize";

const AssistantPanel = lazy(() => import("./AssistantPanel"));



export function AssistantDock({ scope }: { scope: string }) {
  const open = useAssistant((s) => s.open);
  const width = useAssistantWidth();
  const left = useAssistant((s) => s.layout === "chat-left");
  const sidebarWidth = useStore((s) => s.target?.kind === "folder" && !s.homeOpen && !s.sidebarCollapsed ? s.sidebarWidth : 0);
  const maximum = maxAssistantWidth(window.innerWidth, sidebarWidth);
  const setWidth = useAssistant((s) => s.setWidth);
  const mounted = useRef(open);
  if (open) mounted.current = true;
  const stopResize = useRef<(() => void) | null>(null);
  useEffect(() => { void import("./AssistantPanel"); }, []);
  useEffect(() => () => stopResize.current?.(), []);

  return <div className="assistant-dock sidebar-motion relative shrink-0" style={{ width: open ? `var(--assistant-live-width, ${width}px)` : 0 }}>
    <div className="absolute inset-0 overflow-hidden" aria-hidden={!open} {...(!open ? { inert: "" } : {})}>
      {mounted.current && <Suspense fallback={null}><AssistantPanel scope={scope} /></Suspense>}
    </div>
    {open && <div role="separator" aria-orientation="vertical" aria-label="Resize assistant" aria-valuemin={MIN_ASSISTANT_WIDTH} aria-valuemax={maximum} aria-valuenow={width}
      className={`assistant-resize-handle absolute inset-y-0 ${left ? "-right-[5px]" : "-left-[5px]"} z-40 w-[10px] cursor-ew-resize touch-none`} tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || stopResize.current) return;
        event.preventDefault();
        stopResize.current = startSidebarResize(event.currentTarget, event, width, (next) => flushSync(() => setWidth(next)), () => { stopResize.current = null; }, { edge: left ? "left" : "right", property: "--assistant-live-width", kind: "assistant", minimum: MIN_ASSISTANT_WIDTH, maximum });
      }} onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setWidth(Math.max(MIN_ASSISTANT_WIDTH, Math.min(maximum, width + ((event.key === "ArrowLeft") === left ? -20 : 20)))); }
      }} />}
  </div>;
}
