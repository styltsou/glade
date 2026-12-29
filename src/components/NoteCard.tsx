import { isPdfPath } from "@/lib/paths";
import { useState, useCallback, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Pin as DrawingPinFilledIcon, PinOff as PinOffIcon, Trash2 as TrashIcon, Pencil as PencilIcon, Copy as CopyIcon, FilePen as FilePenIcon, PanelTop as NewTabIcon, Columns2 as ColumnsIcon, FolderSearch as FolderSearchIcon, ClipboardCopy as ClipboardCopyIcon } from "lucide-react";
import { useStore } from "@/store";
import { FileIcon, useIsBoard } from "@/components/FileIcon";
import { PdfCover } from "@/components/PdfCover";
import { NoteExcerpt } from "@/components/NoteExcerpt";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { CardTip, TruncatedTip } from "@/components/ui/tooltip";
import type { NoteCard as NoteCardType } from "@/types";
import { parseBoard } from "@/lib/board";
import { useNoteLabel } from "@/lib/noteLabel";
import { bindingFor, formatClick, formatShortcut } from "@/lib/keybindings";
import { copyPath, revealInFileManager } from "@/lib/fileActions";
import { createNoteFromPdf } from "@/lib/pdfNote";
import { MAX_VISIBLE_TAGS, visibleTagCount } from "@/lib/tagOverflow";
import { TAG_PILL } from "@/lib/tagStyle";
import { cn } from "@/lib/utils";

/** Space between tags, in px (gap-1.5). */
const TAG_GAP = 6;

/** A tag at the size cards use. */
// Line height of its own: a tighter one clips descenders (the g in "glade") where the label truncates.
const CARD_TAG = cn(TAG_PILL, "px-2.5 py-0.5 text-xs leading-4");

/** Space under a text that fits, in px: the card's own padding (p-4). */
const EXCERPT_BOTTOM = 16;

/** What a card shows of its note, down to the card's bottom edge. It fades out there when there is more of it. */
function CardBody({ children }: { children: ReactNode }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const content = box?.firstElementChild as HTMLElement | null | undefined;
    if (!box || !content) return;
    const measure = () => setClipped(content.offsetHeight > box.clientHeight - EXCERPT_BOTTOM + 1);
    measure();
    // The text grows when a picture or a formula in it loads.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={boxRef} data-clipped={clipped || undefined} className="note-card-excerpt -mb-4 min-h-0 flex-1 overflow-hidden pb-4">
      <div className="text-[13px] text-muted-foreground">{children}</div>
    </div>
  );
}

/** A PDF's name under its picture, on one line. It fades out at the end when there is more of it. */
function PdfName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [name]);

  return (
    <span
      ref={ref}
      data-truncate
      data-clipped={clipped || undefined}
      className="card-name min-w-0 flex-1 overflow-hidden whitespace-nowrap text-base font-semibold leading-snug text-foreground"
    >
      {name}
    </span>
  );
}

/** A board's columns and how many cards each holds; its text when it can't be read as a board. */
function BoardSummary({ text, path }: { text: string; path: string }) {
  const parsed = useMemo(() => parseBoard(text), [text]);
  if (!parsed.ok) return <NoteExcerpt text={text} notePath={path} />;
  return (
    <ul className="space-y-0.5 leading-5">
      {parsed.board.columns.map((column, i) => (
        <li key={i} className="flex items-baseline justify-between gap-3">
          <TruncatedTip label={column.name} align="start"><span className="truncate">{column.name}</span></TruncatedTip>
          <span className="shrink-0 tabular-nums text-foreground">{column.cards.length}</span>
        </li>
      ))}
    </ul>
  );
}

interface NoteCardProps {
  card: NoteCardType;
  onOpen?: () => void;
  showPin?: boolean;
}

export function NoteCard({ card, onOpen, showPin = true }: NoteCardProps) {
  const selectNote = useStore((state) => state.selectNote);
  const label = useNoteLabel()(card.path, card.title);
  // A PDF has no text to show: its card is its first page and its name.
  const pdf = isPdfPath(card.path);
  const board = useIsBoard(card.path);
  const duplicateNote = useStore((state) => state.duplicateNote);
  const pinNote = useStore((state) => state.pinNote);
  const unpinNote = useStore((state) => state.unpinNote);
  const openRename = useStore((state) => state.openRename);
  const openNote = useStore((state) => state.openNote);
  const openDelete = useStore((state) => state.openDelete);
  const prefetchNote = useStore((state) => state.prefetchNote);
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(Math.min(card.tags.length, MAX_VISIBLE_TAGS));
  const measureRef = useRef<HTMLDivElement>(null);

  // How many tags fit beside the "+N" tag, from the real widths of a hidden copy of them.
  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const calculate = () => {
      const items = Array.from(measure.children) as HTMLElement[];
      const more = items.pop();
      setVisibleCount(
        visibleTagCount({
          widths: items.map((item) => item.offsetWidth),
          total: card.tags.length,
          available: container.clientWidth,
          moreWidth: more?.offsetWidth ?? 0,
          gap: TAG_GAP,
        }),
      );
    };

    calculate();
    const observer = new ResizeObserver(calculate);
    observer.observe(container);
    // The copy changes width when the font arrives after the first measure.
    observer.observe(measure);
    return () => observer.disconnect();
  }, [card.tags]);

  const handleClick = useCallback((e: MouseEvent | KeyboardEvent) => {
    // Pass partial data for optimistic UI
    // Do not await so navigation feels instant
    const partial = {
      path: card.path,
      title: card.title,
      tags: card.tags,
      preview: card.preview,
    };
    if (e.ctrlKey || e.metaKey) void openNote(card.path, "tab", partial);
    else if (e.altKey) void openNote(card.path, "side", partial);
    else selectNote(card.path, partial);
    onOpen?.();
  }, [card, selectNote, openNote, onOpen]);

  const handleMouseEnter = useCallback(() => {
    prefetchNote(card.path);
  }, [card.path, prefetchNote]);

  return (
    <ContextMenu>
      <ContextMenuTrigger className="group/menu block h-full">
        <CardTip name={label}>
          <div
            onClick={handleClick}
            onMouseEnter={handleMouseEnter}
            tabIndex={0}
            role="button"
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleClick(e);
              }
            }}
            className={cn(!pdf && "min-h-28 max-h-46 p-4", `
              group relative flex flex-col gap-2 text-left w-full h-full
              rounded-lg cursor-pointer
              bg-card border border-border/70 shadow-xs
              transition-[border-color,background-color] duration-100
              hover:border-foreground/15 hover:bg-accent/20
              group-data-[state=open]/menu:border-foreground/15 group-data-[state=open]/menu:bg-accent/30
              active:bg-accent/30
              focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50
            `)}
          >
            {pdf && <PdfCover path={card.path} modified={card.modified} />}

            {/* Title */}
            <div className={cn("flex items-start gap-1 min-w-0 shrink-0", pdf && "px-3 pt-0.5 pb-2.5")}>
              {showPin && card.pinned && (
                <DrawingPinFilledIcon className="size-3.5 mt-1 mr-0.5 shrink-0 text-primary rotate-45" />
              )}
              {/* Its outline starts where the text below does, as heavy as the title beside it. */}
              <FileIcon path={card.path} plain={false} className="-ml-px mt-[3px] size-4 shrink-0 text-muted-foreground [stroke-width:2.5]" richClassName="mr-0.5 mt-0.5 size-[18px]" />
              {pdf ? <PdfName name={label} /> : (
                <span data-truncate className="text-base font-semibold text-foreground leading-snug line-clamp-2 pr-2 [overflow-wrap:anywhere]">
                  {label}
                </span>
              )}
            </div>

            {card.tags.length > 0 && (
              <div ref={containerRef} className="relative mb-1 flex items-center gap-1.5 overflow-hidden min-w-0 shrink-0">
                {/* A hidden copy of the tags and the "+N" tag: what is measured to see how many fit. */}
                <div ref={measureRef} aria-hidden className="pointer-events-none invisible absolute flex gap-1.5 whitespace-nowrap">
                  {card.tags.slice(0, MAX_VISIBLE_TAGS).map((tag) => (
                    <span key={tag} className={cn(CARD_TAG, "max-w-[120px] shrink-0")}>
                      <span className="truncate">{tag}</span>
                    </span>
                  ))}
                  <span className={CARD_TAG}>+{card.tags.length}</span>
                </div>
                {card.tags.slice(0, visibleCount).map((tag) => (
                  <TruncatedTip key={tag} label={tag}>
                    <span className={cn(CARD_TAG, "max-w-[120px] shrink-0")}>
                      <span data-truncate className="truncate">{tag}</span>
                    </span>
                  </TruncatedTip>
                ))}
                {card.tags.length > visibleCount && (
                  <Popover open={isPopoverOpen} onOpenChange={setIsPopoverOpen}>
                    <PopoverTrigger asChild>
                      <span
                        onMouseEnter={() => setIsPopoverOpen(true)}
                        onMouseLeave={() => setIsPopoverOpen(false)}
                        className={cn(CARD_TAG, "shrink-0 cursor-pointer whitespace-nowrap hover:bg-primary/20 hover:border-primary/30 data-[state=open]:bg-primary/25 data-[state=open]:border-primary/40 transition-colors")}
                      >
                        +{card.tags.length - visibleCount}
                      </span>
                    </PopoverTrigger>
                    <PopoverContent
                      side="top"
                      align="start"
                      className="w-auto p-2 flex flex-wrap gap-1.5 max-w-[280px]"
                      onMouseEnter={() => setIsPopoverOpen(true)}
                      onMouseLeave={() => setIsPopoverOpen(false)}
                    >
                      {card.tags.slice(visibleCount).map((tag) => (
                        <span key={tag} className={cn(CARD_TAG, "max-w-full")}>
                          <span className="truncate">{tag}</span>
                        </span>
                      ))}
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            )}

            {/* Preview */}
            {card.excerpt ? (
              <CardBody>
                {board ? <BoardSummary text={card.excerpt} path={card.path} /> : <NoteExcerpt text={card.excerpt} notePath={card.path} />}
              </CardBody>
            ) : (
              !pdf && card.preview && <span className="text-[13px] text-muted-foreground leading-relaxed line-clamp-2">{card.preview}</span>
            )}
          </div>
        </CardTip>
      </ContextMenuTrigger>

      <ContextMenuContent className="min-w-48">
        <ContextMenuItem onClick={() => openNote(card.path, "tab")}>
          <NewTabIcon className="mr-2 h-4 w-4" />
          Open in new tab
          <ContextMenuShortcut>{formatClick("mod")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => openNote(card.path, "side")}>
          <ColumnsIcon className="mr-2 h-4 w-4" />
          Open to the side
          <ContextMenuShortcut>{formatClick("alt")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        {card.pinned ? (
          <ContextMenuItem onClick={() => unpinNote(card.path)}>
            <PinOffIcon className="mr-2 h-4 w-4" />
            Unpin note
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onClick={() => pinNote(card.path)}>
            <DrawingPinFilledIcon className="mr-2 h-4 w-4" />
            Pin note
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => openRename(card.path)}>
          <PencilIcon className="mr-2 h-4 w-4" />
          Rename file
          <ContextMenuShortcut>{formatShortcut(bindingFor("rename-file")!)}</ContextMenuShortcut>
        </ContextMenuItem>
        {!isPdfPath(card.path) && (
          <ContextMenuItem onClick={() => duplicateNote(card.path)}>
            <CopyIcon className="mr-2 h-4 w-4" />
            Duplicate
          </ContextMenuItem>
        )}
        {isPdfPath(card.path) && (
          <ContextMenuItem onClick={() => void createNoteFromPdf(card.path)}>
            <FilePenIcon className="mr-2 h-4 w-4" />
            Create Markdown note
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => revealInFileManager(card.path)}>
          <FolderSearchIcon className="mr-2 h-4 w-4" />
          Reveal in file manager
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void copyPath(card.path)}>
          <ClipboardCopyIcon className="mr-2 h-4 w-4" />
          Copy path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => openDelete(card.path, label)}>
          <TrashIcon className="mr-2 h-4 w-4" />
          Delete note
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
