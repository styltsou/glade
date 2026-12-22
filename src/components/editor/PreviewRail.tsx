import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "motion/react";
import type { Editor } from "@tiptap/core";

import { SectionRail } from "@/components/SectionRail";

// The rail's pure helpers live with the shared rail; re-exported here for the tests beside this file.
export { getOutlineScrollAdjustment, isPreviewRailSectionHighlighted } from "@/components/SectionRail";

type Section = {
  id: string;
  label: string;
  level: number;
  /** Index of the heading among the note's top-level blocks. */
  block: number;
  /** Document position: moves with every edit above, so it is not compared. */
  position: number;
};

type SectionBoundary = Pick<Section, "id"> & {
  top: number;
};

const SECTION_SCROLL_OFFSET = 72;
const ACTIVE_SECTION_LINE = 0.28;
const MIN_PREVIEW_RAIL_SECTIONS = 1;
const MIN_PREVIEW_RAIL_OVERFLOW_RATIO = 0.25;

export function shouldShowPreviewRail(
  sectionCount: number,
  scrollHeight: number,
  clientHeight: number,
) {
  return (
    sectionCount >= MIN_PREVIEW_RAIL_SECTIONS &&
    clientHeight > 0 &&
    scrollHeight - clientHeight >=
      clientHeight * MIN_PREVIEW_RAIL_OVERFLOW_RATIO
  );
}

function readSections(editor: Editor): Section[] {
  const sections: Section[] = [];
  editor.state.doc.forEach((node, position, block) => {
    if (node.type.name !== "heading") return;

    sections.push({
      id: `section-${sections.length}`,
      label: node.textContent.trim() || "Untitled section",
      level: Number(node.attrs.level) || 1,
      block,
      position,
    });
  });

  return sections;
}

function sectionsAreEqual(previous: Section[], next: Section[] | null) {
  return (
    next !== null &&
    previous.length === next.length &&
    previous.every(
      (section, index) =>
        section.id === next[index]?.id &&
        section.label === next[index]?.label &&
        section.level === next[index]?.level &&
        section.block === next[index]?.block,
    )
  );
}

export function getVisibleSectionIds(
  sections: readonly SectionBoundary[],
  viewportTop: number,
  viewportBottom: number,
) {
  return sections.flatMap((section, index) => {
    const nextSectionTop = sections[index + 1]?.top ?? Number.POSITIVE_INFINITY;
    return section.top < viewportBottom && nextSectionTop > viewportTop
      ? [section.id]
      : [];
  });
}

// Memoized: the editor around it renders on every keystroke, and a long note has hundreds of marks.
export const PreviewRail = memo(function PreviewRail({
  editor,
  scrollContainerRef,
  noteKey,
  host,
}: {
  editor: Editor;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  /** Changes when another note is shown, so measurements start over. */
  noteKey: string;
  /** The overlay element the rail is drawn into (one per pane). */
  host: HTMLElement | null;
}) {
  const shouldReduceMotion = useReducedMotion();
  const [sections, setSections] = useState(() => readSections(editor));
  const [isRailVisible, setIsRailVisible] = useState(false);
  const [activeId, setActiveId] = useState(sections[0]?.id ?? "");
  const [visibleSectionIds, setVisibleSectionIds] = useState<string[]>([]);
  const [railHost, setRailHost] = useState<HTMLElement | null>(null);
  // `sections` only changes when the rail looks different; current positions are kept here.
  const latestSectionsRef = useRef(sections);
  const activeIdRef = useRef(activeId);
  const visibleSectionIdsRef = useRef(visibleSectionIds);

  activeIdRef.current = activeId;
  visibleSectionIdsRef.current = visibleSectionIds;

  const visibleSectionIdSet = useMemo(
    () => new Set(visibleSectionIds),
    [visibleSectionIds],
  );

  useEffect(() => {
    const refreshSections = () => {
      const nextSections = readSections(editor);
      latestSectionsRef.current = nextSections;
      setSections((current) =>
        sectionsAreEqual(current, nextSections) ? current : nextSections,
      );
    };

    refreshSections();
    editor.on("update", refreshSections);
    return () => {
      editor.off("update", refreshSections);
    };
  }, [editor]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    setRailHost(host);

    return () => setRailHost(null);
  }, [scrollContainerRef, noteKey, host]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    let frame = 0;
    const updateVisibility = () => {
      frame = 0;
      const nextIsVisible = shouldShowPreviewRail(
        sections.length,
        container.scrollHeight,
        container.clientHeight,
      );
      setIsRailVisible((current) =>
        current === nextIsVisible ? current : nextIsVisible,
      );
      if (!nextIsVisible) {
        setVisibleSectionIds([]);
      }
    };
    const scheduleUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(updateVisibility);
    };

    updateVisibility();
    editor.on("update", scheduleUpdate);
    const resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(container);
    resizeObserver.observe(editor.view.dom);

    return () => {
      editor.off("update", scheduleUpdate);
      resizeObserver.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [editor, scrollContainerRef, sections.length, noteKey]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !isRailVisible) return;

    let frame = 0;
    const updateActiveSection = () => {
      frame = 0;
      const containerRect = container.getBoundingClientRect();
      const activeLine =
        containerRect.top + container.clientHeight * ACTIVE_SECTION_LINE;
      const latestSections = latestSectionsRef.current;
      let nextActiveId = latestSections[0]?.id ?? "";
      const sectionBoundaries: SectionBoundary[] = [];

      for (const section of latestSections) {
        const node = editor.view.nodeDOM(section.position);
        if (!(node instanceof HTMLElement)) continue;
        const top = node.getBoundingClientRect().top;
        sectionBoundaries.push({ id: section.id, top });
        if (top <= activeLine) {
          nextActiveId = section.id;
        }
      }
      const nextVisibleSectionIds = getVisibleSectionIds(
        sectionBoundaries,
        containerRect.top,
        containerRect.bottom,
      );

      if (nextActiveId !== activeIdRef.current) {
        activeIdRef.current = nextActiveId;
        setActiveId(nextActiveId);
      }
      if (
        nextVisibleSectionIds.length !== visibleSectionIdsRef.current.length ||
        nextVisibleSectionIds.some(
          (id, index) => id !== visibleSectionIdsRef.current[index],
        )
      ) {
        visibleSectionIdsRef.current = nextVisibleSectionIds;
        setVisibleSectionIds(nextVisibleSectionIds);
      }
    };
    const scheduleUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(updateActiveSection);
    };

    updateActiveSection();
    container.addEventListener("scroll", scheduleUpdate, { passive: true });
    const resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(container);
    resizeObserver.observe(editor.view.dom);

    return () => {
      container.removeEventListener("scroll", scheduleUpdate);
      resizeObserver.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [editor, isRailVisible, scrollContainerRef, sections, noteKey]);

  if (!isRailVisible || !railHost) return null;

  const goToSection = (index: number) => {
    const section = latestSectionsRef.current[index];
    if (!section) return;
    const container = scrollContainerRef.current;
    const node = editor.view.nodeDOM(section.position);
    if (!container || !(node instanceof HTMLElement)) return;

    const containerRect = container.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    container.scrollTo({
      top:
        container.scrollTop +
        nodeRect.top -
        containerRect.top -
        SECTION_SCROLL_OFFSET,
      behavior: shouldReduceMotion ? "auto" : "smooth",
    });
    setActiveId(section.id);
  };

  return createPortal(
    <SectionRail
      sections={sections}
      activeId={activeId}
      visibleIds={visibleSectionIdSet}
      onSelect={goToSection}
      ariaLabel="Note sections"
      outlineLabel="Note outline"
      className="absolute top-1/2 left-[6px] z-[60] -translate-y-1/2"
    />,
    railHost,
  );
});
