import { useState, useRef, useCallback, useEffect, useLayoutEffect } from "react";
import { X as Cross2Icon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useStore } from "@/store";
import { usePaneNote } from "@/components/editor/PaneContext";
import { TAG_PILL } from "@/lib/tagStyle";
import { cn } from "@/lib/utils";
import type { TagCount } from "@/types";

/** Same padding, border and type as a saved tag, so the box is the tag it will become. */
const TAG_BOX = "h-7 px-2.5 border border-transparent text-[13px] font-medium";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const TAG_SHOWN = { opacity: 1, scale: 1 };
/** A removed tag is gone almost at once... */
const TAG_EXIT = { opacity: 0, scale: 0.9, pointerEvents: "none" as const, transition: { duration: 0.08, ease: EASE_OUT } };
/** ...while the tags after it slide back into its place. */
const SLIDE_BACK = { duration: 0.12, ease: EASE_OUT };
const NONE = { duration: 0 };

export function TagInput() {
  const activeNote = usePaneNote();
  const updateNoteTags = useStore((state) => state.updateNoteTags);
  const allTags = useStore((state) => state.tags);
  const tags = activeNote?.tags ?? [];
  const reduceMotion = useReducedMotion();

  // Only a removal slides things. On an add the new tag takes the box's place
  // and the box jumps straight to its new spot instead of travelling there.
  const tagCount = useRef(tags.length);
  const removing = tags.length < tagCount.current;
  useEffect(() => {
    tagCount.current = tags.length;
  });
  const tagMotion = reduceMotion
    ? NONE
    : { duration: 0.12, ease: EASE_OUT, layout: removing ? SLIDE_BACK : NONE };
  // Measure positions only when the tags change, so a re-render mid-slide
  // (typing, the exit finishing) can't cut the slide short.
  const layoutKey = tags.join("\n");

  const [inputValue, setInputValue] = useState("");
  const [typedValue, setTypedValue] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [positionAbove, setPositionAbove] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (showSuggestions && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setPositionAbove(spaceBelow < 200);
    }
  }, [showSuggestions]);

  // Filter and sort suggestions based on relevance and popularity
  const query = typedValue.trim().toLowerCase();
  const allSuggestions = query
    ? allTags
        .filter(
          (t: TagCount) =>
            t.name.toLowerCase().includes(query) &&
            !tags.includes(t.name.toLowerCase()),
        )
        .sort((a: TagCount, b: TagCount) => {
          const aName = a.name.toLowerCase();
          const bName = b.name.toLowerCase();
          const aStarts = aName.startsWith(query);
          const bStarts = bName.startsWith(query);

          // Priority 1: Prefix matches over substring matches
          if (aStarts && !bStarts) return -1;
          if (!aStarts && bStarts) return 1;

          // Priority 2: Popularity (usage count)
          if (a.count !== b.count) return b.count - a.count;

          // Priority 3: Alphabetical order for identical counts
          return aName.localeCompare(bName);
        })
        .slice(0, 10)
    : [];

  const suggestions = allSuggestions;

  useLayoutEffect(() => {
    const container = suggestionsRef.current;
    if (!container) return;
    
    const selectedItem = container.querySelector('[data-selected="true"]');
    if (!selectedItem) return;
    
    const containerRect = container.getBoundingClientRect();
    const itemRect = selectedItem.getBoundingClientRect();
    
    const relativeTop = itemRect.top - containerRect.top;
    const relativeBottom = itemRect.bottom - containerRect.top;
    
    if (relativeBottom > containerRect.height - 4) {
      container.scrollTop += relativeBottom - (containerRect.height - 4);
    } else if (relativeTop < 4) {
      container.scrollTop += relativeTop - 4;
    }
  }, [selectedIndex]);

  const addTag = useCallback(
    (tag: string) => {
      const normalised = tag.trim().toLowerCase();
      if (normalised && !tags.includes(normalised)) {
        updateNoteTags([...tags, normalised], activeNote?.path);
      }
      setInputValue("");
      setTypedValue("");
      setShowSuggestions(false);
      setSelectedIndex(0);
    },
    [tags, updateNoteTags],
  );

  const removeTag = useCallback(
    (tag: string) => {
      updateNoteTags(tags.filter((t: string) => t !== tag), activeNote?.path);
    },
    [tags, updateNoteTags],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Tab" && suggestions.length > 0) {
        e.preventDefault();
        const nextIndex = e.shiftKey
          ? (selectedIndex + suggestions.length - 1) % suggestions.length
          : (selectedIndex + 1) % suggestions.length;

        setSelectedIndex(nextIndex);
        setInputValue(suggestions[nextIndex].name);
      } else if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
        if (showSuggestions && suggestions.length > 0 && selectedIndex >= 0) {
          addTag(suggestions[selectedIndex].name);
        } else if (inputValue.trim()) {
          addTag(inputValue);
        }
      } else if (e.key === "Backspace" && !inputValue && tags.length > 0) {
        removeTag(tags[tags.length - 1]);
      } else if (e.key === "Escape") {
        setShowSuggestions(false);
        setSelectedIndex(0);
        setInputValue("");
        setTypedValue("");
        inputRef.current?.blur();
      } else if (e.key === "ArrowDown" && suggestions.length > 0) {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % suggestions.length);
      } else if (e.key === "ArrowUp" && suggestions.length > 0) {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + suggestions.length - 1) % suggestions.length);
      }
    },
    [inputValue, typedValue, tags, addTag, removeTag, suggestions, selectedIndex, showSuggestions],
  );

  return (
    // Keyed by note: switching notes swaps the tags at once instead of animating them all.
    <div key={activeNote?.path} className="relative flex items-center gap-1.5 flex-wrap">
      {/* popLayout takes a leaving tag out of the flow right away, so the
          others start sliding over while it fades. */}
      <AnimatePresence initial={false} mode="popLayout">
      {tags.map((tag: string) => (
        <motion.span
          key={tag}
          layout="position"
          layoutDependency={layoutKey}
          // No entrance: the box was already this tag, so it just stays put.
          // A fade-in left a blank frame between the text and the tag.
          initial={false}
          animate={TAG_SHOWN}
          exit={reduceMotion ? { opacity: 0, transition: NONE } : TAG_EXIT}
          transition={tagMotion}
          // On hover the × gets an 18px circle, 5px from the pill's top, bottom
          // and end (4px of padding and the border), so their curves share a centre.
          // That leaves ~10.5px on each side of the ×, close to the 11px before the text.
          className={cn(TAG_PILL, "group h-7 px-2.5 hover:pr-1 text-[13px] transition-[padding,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-primary/30 hover:bg-primary/15 cursor-default select-none motion-reduce:transition-colors")}
        >
          {/* Tags are lowercase, so the eye centers the x-height, which sits
              1px below the middle when the caps are centered. Lift the text,
              not the ×. */}
          <span className="-translate-y-px">{tag}</span>
          <button
            type="button"
            aria-label={`Remove ${tag}`}
            onClick={() => removeTag(tag)}
            className="flex h-[18px] w-0 items-center justify-center overflow-hidden rounded-full opacity-0 transition-[width,margin,opacity,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:ml-[5px] group-hover:w-[18px] group-hover:opacity-70 hover:bg-primary/20 hover:!opacity-100 active:bg-primary/30 cursor-pointer motion-reduce:transition-none"
          >
            <Cross2Icon className="size-3 shrink-0 scale-75 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:scale-100" />
          </button>
        </motion.span>
      ))}
      </AnimatePresence>

      <motion.div layout="position" layoutDependency={layoutKey} transition={tagMotion} className="relative" ref={containerRef}>
        {/* Invisible copy of the text sizes the box; the input sits on top of it.
            (As a grid or flex item the input's own default width, about 20
            characters, would win.) */}
        <span aria-hidden className={cn(TAG_BOX, "invisible inline-flex items-center whitespace-pre")}>
          {inputValue || "+ add tag"}
        </span>
        <input
          ref={inputRef}
          className={cn(
            TAG_BOX,
            // pb-0.5 lifts the text 1px, like the saved tag's.
            "absolute inset-0 w-full min-w-0 pb-0.5 rounded-full bg-foreground/[0.06] text-muted-foreground outline-none placeholder:text-muted-foreground/60 hover:bg-foreground/[0.1] focus:border-primary focus:bg-transparent focus:text-foreground focus:ring-0 transition-colors",
          )}
          value={inputValue}
          onChange={(e) => {
            const val = e.target.value;
            setInputValue(val);
            setTypedValue(val);
            setShowSuggestions(true);
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => {
            setTimeout(() => {
              setShowSuggestions(false);
              setSelectedIndex(0);
              setInputValue("");
              setTypedValue("");
            }, 150);
          }}
          placeholder="+ add tag"
        />

        {showSuggestions && suggestions.length > 0 && (
          <div 
            ref={suggestionsRef}
            className={cn(
              "absolute left-0 bg-popover border border-border rounded-md shadow-xl min-w-[160px] z-50 flex flex-col gap-0.5 p-1 max-h-[132px] overflow-y-auto",
              positionAbove ? "bottom-full mb-1" : "top-full mt-1"
            )}
            style={{ scrollbarWidth: 'none' }}
          >
            {suggestions.map((s: TagCount, index: number) => (
              <div
                key={s.name}
                onClick={() => addTag(s.name)}
                data-selected={index === selectedIndex}
                className={cn(
                  "flex items-center justify-between gap-4 cursor-pointer py-1 px-2 rounded-sm relative select-none outline-none",
                  index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"
                )}
              >
                <span className="font-medium text-[12px]">{s.name}</span>
                {s.count > 1 && (
                  <span className="text-[10px] text-muted-foreground">{s.count}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
}
