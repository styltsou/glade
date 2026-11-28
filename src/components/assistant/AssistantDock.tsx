import { lazy, Suspense, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useAssistant } from "@/store/assistant";
import { startSidebarResize } from "@/lib/sidebarResize";

const AssistantPanel = lazy(() => import("./AssistantPanel"));

export function AssistantDock({ scope }: { scope: string }) {
  const open = useAssistant((s) => s.open);
  const width = useAssistant((s) => s.width);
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
    {open && <div role="separator" aria-orientation="vertical" aria-label="Resize assistant" aria-valuemin={280} aria-valuemax={600} aria-valuenow={width}
      className="assistant-resize-handle absolute inset-y-0 -left-[5px] z-40 w-[10px] cursor-ew-resize touch-none" tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || stopResize.current) return;
        event.preventDefault();
        stopResize.current = startSidebarResize(event.currentTarget, event, width, (next) => flushSync(() => setWidth(next)), () => { stopResize.current = null; }, { edge: "right", property: "--assistant-live-width", kind: "assistant", minimum: 280 });
      }} onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setWidth(Math.max(280, Math.min(600, width + (event.key === "ArrowLeft" ? 20 : -20)))); }
      }} />}
  </div>;
}
