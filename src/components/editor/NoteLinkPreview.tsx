import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { Columns2, ExternalLink } from "lucide-react";
import { isOpenableWebHref } from "@/lib/links";
import { classifyLinks } from "@/lib/openLink";
import { baseName, isPdfPath } from "@/lib/paths";
import { useStore } from "@/store";
import { openEditorsFor } from "@/lib/fileChanges";
import { isMac } from "@/lib/keybindings";
import { splitNoteTitle } from "@/lib/noteTitle";
import { HoverTip, Tip, TruncatedTip } from "@/components/ui/tooltip";
import { linkTitle } from "@/components/editor/extensions/LinkBehavior";
import { NoteExcerpt } from "@/components/NoteExcerpt";
import { PdfCover } from "@/components/PdfCover";
import { cn } from "@/lib/utils";
import type { NoteData } from "@/types";

/** `title` is the one written in the link, and `at` where the link is. */
type Link = { title: string | null; at: DOMRect };
type PreviewBase = Link & { path: string; x: number; y: number };
type Preview = (PreviewBase & { kind: "note"; note: NoteData }) | (PreviewBase & { kind: "pdf"; name: string; modified: string | null });

/** Preview local note links without changing the focused note or tab. One to nothing says so. */
export function NoteLinkPreview({ pane, from, paneIndex }: { pane: RefObject<HTMLElement>; from: string; paneIndex: number }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  /** The hovered link, when there is nothing at the end of it. */
  const [missing, setMissing] = useState<Link | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const openTimer = useRef<ReturnType<typeof setTimeout>>();
  const revision = useRef(0);

  useEffect(() => {
    const host = pane.current;
    setPreview(null);
    setMissing(null);
    if (!host) return;
    const close = () => { setMissing(null); clearTimeout(openTimer.current); revision.current++; closeTimer.current = setTimeout(() => setPreview(null), 180); };
    const enter = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>(".tiptap a[href]");
      if (!anchor || !host.contains(anchor) || anchor.contains(event.relatedTarget as Node | null)) return;
      clearTimeout(closeTimer.current);
      clearTimeout(openTimer.current);
      setPreview(null);
      setMissing(null);
      const href = anchor.getAttribute("href");
      if (!href) return;
      const current = ++revision.current;
      openTimer.current = setTimeout(async () => {
        try {
          const [info] = await classifyLinks(from, [href]);
          if (current !== revision.current || !anchor.isConnected) return;
          if (info.kind === "missing" && !info.url && !isOpenableWebHref(href)) return setMissing({ title: linkTitle(anchor), at: anchor.getBoundingClientRect() });
          const width = 320;
          const rect = anchor.getBoundingClientRect();
          const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
          const y = rect.bottom + 8;
          if (info.kind === "file" && info.abs && isPdfPath(info.abs)) {
            const path = info.rel ?? info.abs;
            setPreview({ kind: "pdf", path, name: baseName(info.abs), title: linkTitle(anchor), at: rect, modified: info.modified ?? null, x, y });
            return;
          }
          if (info.kind !== "inside" && info.kind !== "outside") return;
          const path = info.kind === "inside" ? info.rel : info.abs;
          if (!path) return;
          const note = useStore.getState().noteCache[path] ?? await invoke<NoteData>("read_note", { path });
          if (current !== revision.current || !anchor.isConnected) return;
          const live = openEditorsFor(path).find((editor) => editor.unsaved());
          const displayed = live ? { ...note, preview: "", body: live.content() } : note;
          setPreview({ kind: "note", path, note: displayed, title: linkTitle(anchor), at: rect, x, y });
        } catch { /* Unreadable links don't have a preview. */ }
      }, 350);
    };
    const leave = (event: MouseEvent) => {
      const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>(".tiptap a[href]");
      if (anchor && !anchor.contains(event.relatedTarget as Node | null)) close();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { revision.current++; clearTimeout(openTimer.current); setPreview(null); setMissing(null); } };
    window.addEventListener("keydown", escape);
    host.addEventListener("mouseover", enter);
    host.addEventListener("mouseout", leave);
    host.addEventListener("scroll", close, true);
    return () => {
      revision.current++;
      clearTimeout(openTimer.current); clearTimeout(closeTimer.current);
      window.removeEventListener("keydown", escape);
      host.removeEventListener("mouseover", enter); host.removeEventListener("mouseout", leave); host.removeEventListener("scroll", close, true);
    };
  }, [pane, from]);

  // Below, as above is where a link's own card goes.
  if (missing) return <HoverTip label={missing.title ? `${missing.title} (not found)` : "Not found"} at={missing.at} />;
  if (!preview) return null;
  const heading = preview.kind === "note" ? preview.note.title : preview.name;
  const body = preview.kind === "note" ? splitNoteTitle(preview.note.body).body : "";
  const open = (mode: "tab" | "side") => {
    setPreview(null);
    const store = useStore.getState();
    store.focusGroup(paneIndex);
    void store.openNote(preview.path, mode);
  };
  return <>
    {preview.title && <HoverTip label={preview.title} at={preview.at} side="top" />}
    {createPortal(<div role="dialog" aria-label={`Preview ${heading}`} onMouseEnter={() => clearTimeout(closeTimer.current)} onMouseLeave={() => { closeTimer.current = setTimeout(() => setPreview(null), 180); }}
      className={cn("fixed z-[100] w-80 max-w-[calc(100vw-16px)] rounded-xl border border-border bg-popover px-4 pt-4 text-popover-foreground shadow-xl", preview.kind === "pdf" && "pb-4")}
      style={{ left: preview.x, top: Math.min(preview.y, Math.max(8, window.innerHeight - 220)) }}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><TruncatedTip label={heading} side="top" align="start" className="z-[110]"><p className="truncate text-sm font-semibold">{heading}</p></TruncatedTip><TruncatedTip label={preview.path} align="start" className="z-[110]"><p className="mt-0.5 truncate text-xs text-muted-foreground">{preview.path}</p></TruncatedTip></div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tip label={`Open in tab (${isMac() ? "⌘-click" : "Ctrl-click"})`} side="top" className="z-[110]">
            <button type="button" aria-label="Open in tab" onClick={() => open("tab")} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><ExternalLink className="size-4" /></button>
          </Tip>
          <Tip label={`Open to side (${isMac() ? "⌥-click" : "Alt-click"})`} side="top" className="z-[110]">
            <button type="button" aria-label="Open to side" onClick={() => open("side")} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><Columns2 className="size-4" /></button>
          </Tip>
        </div>
      </div>
      {preview.kind === "pdf" ? (
        <div className="mt-3"><PdfCover path={preview.path} modified={preview.modified} variant="preview" /></div>
      ) : (
        <div className="relative mt-3 max-h-28 overflow-hidden text-muted-foreground">
          {body.trim() ? <NoteExcerpt text={body.slice(0, 12000)} className="text-[13px]" /> : <p className="text-[13px]">This note is empty.</p>}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-b from-transparent to-popover" />
        </div>
      )}
    </div>, document.body)}
  </>;
}
