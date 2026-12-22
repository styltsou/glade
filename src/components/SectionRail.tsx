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
  /** Draw the rail on a glass pill, over content it does not own. */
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
          glass &&
            "w-auto max-h-[60dvh] rounded-full border border-border/60 bg-background/65 px-1 py-1.5 shadow-lg ring-1 ring-foreground/10 backdrop-blur-xl backdrop-saturate-150",
        )}
        onPointerEnter={(event) => {
          cancelOutlineClose();
          setIsPointerInteraction(event.pointerType === "mouse");
          setIsOutlineOpen(true);
        }}
        onPointerLeave={() => setRailHoveredIndex(null)}
      >
        {sections.map((section, index) => {
          const distance =
            hoveredIndex === null
              ? Number.POSITIVE_INFINITY
              : Math.abs(index - hoveredIndex);
          const hoverScale =
            distance === 0
              ? 1
              : distance === 1
                ? 0.72
                : distance === 2
                  ? 0.48
                  : 0.3;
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
                  transform: `scaleX(${hoveredIndex === null ? 0.5 : hoverScale})`,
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
            className="absolute top-1/2 left-[calc(100%+0.5rem)] max-h-[40dvh] w-72 max-w-[calc(100vw-8rem)] origin-left -translate-y-1/2 rounded-md border border-border/60 bg-background/65 p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 backdrop-blur-xl backdrop-saturate-150"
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
                        "flex w-full rounded-md py-2 pr-2 text-left text-sm leading-5 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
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
