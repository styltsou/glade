import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/** An entry in a rail: a heading of a note, or an outline entry of a PDF. */
export interface RailSection {
  id: string;
  label: string;
  /** 1 for a top-level entry, deeper for nested ones. */
  level: number;
}

const OUTLINE_CLOSE_DELAY = 250;
/** A mark's full length by level, in px: the w-5, w-4 and w-3.5 below. */
const MARK_WIDTH = [20, 16, 14] as const;
/** Width of a mark's column (w-6). The tab pads it 6px either side, so
 *  clipping the column down to the marks' extent leaves 6px after them too. */
const MARK_COLUMN = 24;
const markWidth = (level: number) => MARK_WIDTH[Math.min(Math.max(level, 1), 3) - 1];

/** How long a mark is drawn, as a share of its full length: half at rest,
 *  and while one is hovered, shorter the further it is from it. */
export function markScale(index: number, hoveredIndex: number | null) {
  if (hoveredIndex === null) return 0.5;
  const distance = Math.abs(index - hoveredIndex);
  return distance === 0 ? 1 : distance === 1 ? 0.72 : distance === 2 ? 0.48 : 0.3;
}

/**
 * How much of the glass tab's right side to clip away, so it stays as wide
 * as the marks drawn plus the same padding on both sides, and grows with them
 * when a hovered mark lengthens. Clipping, rather than resizing, moves nothing
 * else: the outline card stays put.
 */
export function tabClipRight(sections: readonly RailSection[], hoveredIndex: number | null) {
  let extent = 0;
  sections.forEach((section, index) => {
    extent = Math.max(extent, markWidth(section.level) * markScale(index, hoveredIndex));
  });
  return Math.max(0, MARK_COLUMN - extent);
}
const OUTLINE_EDGE_MARGIN = 24;

export function isPreviewRailSectionHighlighted(
  index: number,
  hoveredIndex: number | null,
  isVisible: boolean,
) {
  return hoveredIndex === null ? isVisible : index === hoveredIndex;
}

export function getOutlineScrollAdjustment(
  viewportTop: number,
  viewportBottom: number,
  itemTop: number,
  itemBottom: number,
) {
  const margin = Math.min(
    OUTLINE_EDGE_MARGIN,
    (viewportBottom - viewportTop) / 4,
  );
  if (itemTop >= viewportTop + margin && itemBottom <= viewportBottom - margin) {
    return 0;
  }
  return (itemTop + itemBottom - viewportTop - viewportBottom) / 2;
}

/**
 * The rail of section marks along a reading view's edge, and the outline card
 * that opens from it on hover or focus. The note view and the PDF viewer share
 * it so both look and behave the same; `glass` floats it over a page it does
 * not own.
 */
export function SectionRail({
  sections,
  activeId,
  visibleIds,
  onSelect,
  ariaLabel,
  outlineLabel,
  glass = false,
  className,
}: {
  sections: RailSection[];
  activeId: string;
  /** Sections in view, colored while the rail is idle; all of them when omitted. */
  visibleIds?: ReadonlySet<string>;
  onSelect: (index: number) => void;
  ariaLabel: string;
  outlineLabel: string;
  /** Draw the rail on a glass tab at the view's edge, over content it does not own. */
  glass?: boolean;
  /** Where the rail sits: it is placed by the view it draws over. */
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [railHoveredIndex, setRailHoveredIndex] = useState<number | null>(null);
  const [isOutlineOpen, setIsOutlineOpen] = useState(false);
  const [isPointerInteraction, setIsPointerInteraction] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);
  const outlineScrollRef = useRef<HTMLDivElement>(null);
  const outlineNavRef = useRef<HTMLElement>(null);
  const closeTimerRef = useRef<number | undefined>(undefined);

  function cancelOutlineClose() {
    if (closeTimerRef.current === undefined) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = undefined;
  }

  function closeOutline() {
    cancelOutlineClose();
    setIsOutlineOpen(false);
    setHoveredIndex(null);
  }

  function scheduleOutlineClose() {
    cancelOutlineClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined;
      if (railRef.current?.contains(document.activeElement)) return;
      setIsOutlineOpen(false);
      setHoveredIndex(null);
    }, OUTLINE_CLOSE_DELAY);
  }

  useEffect(
    () => () => {
      if (closeTimerRef.current !== undefined)
        window.clearTimeout(closeTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!isOutlineOpen || railHoveredIndex === null) return;
    const container = outlineScrollRef.current;
    const item = outlineNavRef.current?.children[railHoveredIndex];
    if (!container || !(item instanceof HTMLElement)) return;
    if (container.scrollHeight <= container.clientHeight) return;

    const viewport = container.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    container.scrollTop += getOutlineScrollAdjustment(
      viewport.top,
      viewport.bottom,
      itemRect.top,
      itemRect.bottom,
    );
  }, [isOutlineOpen, railHoveredIndex]);

  return (
    <div
      ref={railRef}
      className={cn(
        "pointer-events-auto flex items-center",
        className,
      )}
      onPointerEnter={cancelOutlineClose}
      onPointerLeave={scheduleOutlineClose}
      onFocusCapture={(event) => {
        cancelOutlineClose();
        if (event.target.matches(":focus-visible"))
          setIsPointerInteraction(false);
        setIsOutlineOpen(true);
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          closeOutline();
        }
      }}
    >
      <nav
        aria-label={ariaLabel}
        className={cn(
          "note-preview-rail-sections flex max-h-[72dvh] w-6 [scrollbar-width:none] flex-col items-start overflow-y-auto py-1 [&::-webkit-scrollbar]:hidden",
          // The same rail on a glass tab against the view's edge: placed at the
          // edge, its 6px of padding puts the marks where the notes rail has
          // them. Background-colored, with no border or shadow, it vanishes
          // over the view's own background and only shows over a page. Its
          // right side is clipped to the marks drawn (see tabClipRight).
          glass &&
            "w-auto bg-background/90 py-2 pr-1.5 pl-[6px] backdrop-blur-xl backdrop-saturate-150",
        )}
        style={
          glass
            ? {
                clipPath: `inset(0 ${tabClipRight(sections, hoveredIndex)}px 0 0 round 0 8px 8px 0)`,
                transition:
                  reduceMotion || !isPointerInteraction
                    ? undefined
                    : "clip-path 100ms cubic-bezier(0.23, 1, 0.32, 1)",
              }
            : undefined
        }
        onPointerEnter={(event) => {
          cancelOutlineClose();
          setIsPointerInteraction(event.pointerType === "mouse");
          setIsOutlineOpen(true);
        }}
        onPointerLeave={() => setRailHoveredIndex(null)}
      >
        {sections.map((section, index) => {
          const hoverScale = markScale(index, hoveredIndex);
          const isActive = section.id === activeId;
          const isVisible = visibleIds ? visibleIds.has(section.id) : true;
          const isHighlighted = isPreviewRailSectionHighlighted(
            index,
            hoveredIndex,
            isVisible,
          );

          return (
            <button
              key={section.id}
              type="button"
              aria-label={`Go to ${section.label}`}
              aria-current={isActive ? "location" : undefined}
              className="note-preview-rail-section group flex h-3 w-6 shrink-0 items-center justify-start rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              onPointerEnter={(event) => {
                setHoveredIndex(index);
                if (event.pointerType === "mouse") setRailHoveredIndex(index);
              }}
              onFocus={() => setHoveredIndex(index)}
              onBlur={() => setHoveredIndex(null)}
              onClick={() => onSelect(index)}
            >
              <motion.span
                aria-hidden="true"
                data-level={Math.min(section.level, 3)}
                initial={false}
                animate={{
                  transform: `scaleX(${hoverScale})`,
                }}
                transition={
                  reduceMotion || !isPointerInteraction
                    ? { duration: 0 }
                    : {
                        duration: 0.1,
                        ease: [0.23, 1, 0.32, 1],
                      }
                }
                className={cn(
                  "note-preview-rail-mark block h-0.5 origin-left",
                  section.level === 1
                    ? "w-5"
                    : section.level === 2
                      ? "w-4"
                      : "w-3.5",
                  isHighlighted ? "bg-primary" : "bg-muted-foreground/50",
                )}
              />
            </button>
          );
        })}
      </nav>
      {isOutlineOpen ? (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-full w-2"
          />
          <motion.div
            initial={
              reduceMotion || !isPointerInteraction
                ? false
                : { opacity: 0, transform: "scale(0.98)" }
            }
            animate={{ opacity: 1, transform: "scale(1)" }}
            transition={
              reduceMotion || !isPointerInteraction
                ? { duration: 0 }
                : { duration: 0.12, ease: [0.23, 1, 0.32, 1] }
            }
            className={cn(
              "absolute top-1/2 max-h-[40dvh] w-72 max-w-[calc(100vw-8rem)] origin-left -translate-y-1/2 rounded-md border border-border/60 p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-xl backdrop-saturate-150",
              // Over a page it doesn't own (a PDF's white, high-contrast page,
              // even in dark mode) the notes' glass lets too much through.
              glass ? "bg-background/[0.94]" : "bg-background/65",
              // Beside the tab's 6px of right padding, the card lands where
              // the notes card does.
              glass ? "left-[calc(100%+0.125rem)]" : "left-[calc(100%+0.5rem)]",
            )}
          >
            <div
              ref={outlineScrollRef}
              className="-mr-[5px] max-h-[calc(40dvh-0.75rem)] overflow-y-auto pr-[9px]"
            >
              <nav ref={outlineNavRef} aria-label={outlineLabel} className="py-0.5">
                {sections.map((section, index) => {
                  const isActive = section.id === activeId;

                  return (
                    <button
                      key={section.id}
                      type="button"
                      aria-current={isActive ? "location" : undefined}
                      className={cn(
                        // A translucent tint, like the app's other hovers, so it reads the
                        // same on the glass card over a note or a white PDF page.
                        "flex w-full rounded-md py-2 pr-2 text-left text-sm leading-5 outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                        section.level === 1 && "pl-2",
                        section.level === 2 && "pl-5",
                        section.level >= 3 && "pl-8",
                        isActive ? "text-foreground" : "text-muted-foreground",
                      )}
                      onPointerEnter={() => setHoveredIndex(index)}
                      onFocus={() => setHoveredIndex(index)}
                      onClick={() => onSelect(index)}
                    >
                      <span className="min-w-0 break-words">
                        {section.label}
                      </span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </motion.div>
        </>
      ) : null}
    </div>
  );
}
