import { useState, useCallback, useEffect } from "react";
import { CopyIcon } from "@/components/ui/icon-swap";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { Clock, Info, BookOpen, Link2, PencilOff } from "lucide-react";
import { Tip, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { FindBar, FIND_EASE, type FindBarProps } from "./FindBar";
import { TagInput } from "@/components/TagInput";
import { PropertiesPanel } from "./PropertiesPanel";
import { formatRelativeDate } from "@/lib/dates";
import { useStore } from "@/store";
import { bindingFor, formatShortcut } from "@/lib/keybindings";

interface NoteHeaderProps {
  notePath: string;
  noteTitle: string;
  dateLabel?: string | null;
  saveStatus: "unsaved" | "saved" | "idle";
  isEditMode?: boolean;
  /** A board has no title, tags or properties above it: they are in the header. */
  board?: boolean;
  updated?: string | null;
  hasHeadings?: boolean;
  isTocOpen?: boolean;
  /** Without it there is no button for the table of contents. */
  onToggleToc?: () => void;
  /** Whether any note links to this one or is linked from it. */
  hasLinks?: boolean;
  /** Name of the links panel for this note: "Links", or one direction when only that exists. */
  linksLabel?: string;
  isReferencesOpen?: boolean;
  onToggleReferences?: () => void;
  /** The find bar, shown while there is one. */
  find?: FindBarProps | null;
}

export function NoteHeader({ 
  notePath, 
  noteTitle,
  dateLabel,
  saveStatus,
  isEditMode = false,
  board = false,
  updated = null,
  hasHeadings = false,
  isTocOpen = false,
  onToggleToc,
  hasLinks = false,
  linksLabel = "Links",
  isReferencesOpen = false,
  onToggleReferences,
  find = null,
}: NoteHeaderProps) {
  const setNoteEditMode = useStore((s) => s.setNoteEditMode);
  const reduceMotion = useReducedMotion();
  const segments = notePath.split("/");
  const parentPath = segments.slice(0, -1).join("/") || null;
  
  const [copied, setCopied] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const addPropertyPath = useStore((s) => s.addPropertyPath);
  useEffect(() => {
    if (board && addPropertyPath === notePath) setDetailsOpen(true);
  }, [board, addPropertyPath, notePath]);
  useEffect(() => setDetailsOpen(false), [notePath]);

  const handleCopyMarkdown = useCallback(async () => {
    if (!notePath) return;
    try {
      const raw = await invoke<string>("read_note_raw", { path: notePath });
      const stripped = raw.replace(/^---[\s\S]*?---\s*\n?/, "");
      
      let finalMarkdown = stripped.trimStart();
      if (noteTitle && !finalMarkdown.startsWith("# ")) {
        finalMarkdown = `# ${noteTitle}\n\n${finalMarkdown}`;
      }
      
      await writeText(finalMarkdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  }, [notePath, noteTitle]);


  // Autosave normally clears "unsaved" within a second, so only say so when it lingers
  // (a failed save, or an external-edit conflict that blocks writing).
  const [unsavedLingers, setUnsavedLingers] = useState(false);
  useEffect(() => {
    if (saveStatus !== "unsaved") {
      setUnsavedLingers(false);
      return;
    }
    const timer = setTimeout(() => setUnsavedLingers(true), 3000);
    return () => clearTimeout(timer);
  }, [saveStatus]);

  return (
    <div className="flex items-center justify-between h-10 shrink-0 select-none relative">
      <div className="flex items-center pl-3 h-full min-w-0">
        <Breadcrumbs path={parentPath} file={notePath} />
      </div>

      {/* The find card hangs from the top of the toolbar and covers its buttons, which stay put underneath so nothing shifts. */}
      <AnimatePresence>
        {find && (
          <motion.div
            key="find"
            className="absolute right-0 top-0 z-50"
            // Slides all the way down out of the pane's top edge, a drawer from above; the pane
            // clips its overflow, so it is hidden until it moves in. -100% is its own height,
            // so this holds with the replace row open too.
            initial={reduceMotion ? { opacity: 0 } : { y: "-100%" }}
            animate={
              reduceMotion
                ? { opacity: 1, transition: { duration: 0.06 } }
                : { y: 0, transition: { duration: 0.12, ease: FIND_EASE } }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.05 } }
                : { y: "-100%", transition: { duration: 0.08, ease: FIND_EASE } }
            }
          >
            <FindBar {...find} />
          </motion.div>
        )}
      </AnimatePresence>

      <div
        className={cn("flex items-center gap-1 h-full shrink-0 text-[13px] sm:text-[14px] text-muted-foreground self-center -mt-px pr-1 transition-opacity duration-100", find && "pointer-events-none opacity-0")}
        {...(find ? { inert: "" } : {})}
      >
        {unsavedLingers && (
          <span aria-live="polite" className="mr-1 text-xs text-foreground/80 animate-in fade-in-0 duration-150">
            Unsaved
          </span>
        )}

        {/* Flag read-only mode so it is clear why typing does nothing. Click to start editing. */}
        {!isEditMode && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Reading mode. Switch to editing"
                onClick={() => setNoteEditMode(notePath, true)}
                className="press flex size-7 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors hover:text-foreground"
              >
                <PencilOff className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p className="flex items-center gap-2">
                Reading mode
                <span className="opacity-60">{formatShortcut(bindingFor("toggle-edit-mode")!)}</span>
              </p>
            </TooltipContent>
          </Tooltip>
        )}

        {dateLabel && (
          <span className="text-muted-foreground text-xs hidden @[40rem]/pane:flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {dateLabel}
          </span>
        )}

        {onToggleToc && <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                !hasHeadings ? "text-muted-foreground/50 cursor-not-allowed" : "",
                isTocOpen && hasHeadings && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary"
              )}
              onClick={onToggleToc}
              disabled={!hasHeadings}
            >
              <BookOpen className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>Table of Contents ({formatShortcut(bindingFor("toggle-toc")!)})</p>
          </TooltipContent>
        </Tooltip>}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={linksLabel}
              aria-pressed={isReferencesOpen}
              className={cn(
                !hasLinks && "text-muted-foreground/50 cursor-not-allowed",
                isReferencesOpen && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary",
              )}
              onClick={onToggleReferences}
              disabled={!hasLinks}
            >
              <Link2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>{hasLinks ? linksLabel : "No links"}</p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                "text-muted-foreground",
                copied && "bg-primary/10 text-primary"
              )}
              onClick={handleCopyMarkdown}
              disabled={!notePath}
            >
              <CopyIcon copied={copied} className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>Copy as Markdown</p>
          </TooltipContent>
        </Tooltip>

        {board && (
          <Popover open={detailsOpen} onOpenChange={setDetailsOpen}>
            <Tip label="Tags, properties and last edited">
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Note details"
                  className={cn(
                    "h-7 gap-1.5 px-2 text-xs text-muted-foreground",
                    detailsOpen && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary",
                  )}
                >
                  <Info className="size-3.5" />
                  Details
                </Button>
              </PopoverTrigger>
            </Tip>
            <PopoverContent align="end" sideOffset={6} className="w-80">
              <div className="flex flex-col gap-3">
                {updated && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="size-3.5" />
                    <span>Last edited {formatRelativeDate(updated)}</span>
                  </div>
                )}
                <div>
                  <div className="mb-2 text-[13px] font-medium text-muted-foreground">Tags</div>
                  <TagInput />
                </div>
                <PropertiesPanel className="mt-0 border-t border-border/60 pt-3" />
              </div>
            </PopoverContent>
          </Popover>
        )}

      </div>

    </div>
  );
}
