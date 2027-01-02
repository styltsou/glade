import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { dragGhost } from "@/lib/paneDnd";
import { FileIcon } from "@/components/FileIcon";
import { KindIcon } from "@/components/KindIcon";

/** What follows the pointer while something is being dragged. */
export function DragGhost() {
  const g = useSyncExternalStore(dragGhost.subscribe, dragGhost.get);
  if (!g) return null;
  if ("look" in g) return createPortal(<div className="pointer-events-none fixed z-[9999]" style={{ left: g.x, top: g.y }}>{g.look}</div>, document.body);
  return createPortal(
    <div
      className="pointer-events-none fixed z-[9999] flex max-w-64 items-center gap-1.5 rounded-lg bg-popover px-2.5 py-1.5 text-[13px] text-popover-foreground shadow-[var(--elev-pop)]"
      style={{ left: g.x + 12, top: g.y + 10 }}
    >
      {g.page ? <KindIcon kind={g.page} className="size-3.5 shrink-0 opacity-60" richClassName="size-4 opacity-100" /> : g.folder ? <KindIcon kind="folder" className="size-3.5 shrink-0 opacity-60" richClassName="size-4 opacity-100" /> : <FileIcon path={g.path ?? ""} className="size-3.5 shrink-0 opacity-60" richClassName="size-4 opacity-100" />}
      <span className="truncate">{g.label}</span>
    </div>,
    document.body,
  );
}
