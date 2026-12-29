import { useState, useCallback } from "react";
import { CopyIcon, IconSwap } from "@/components/ui/icon-swap";
import { bindingFor, formatShortcut } from "@/lib/keybindings";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { FileText, Code, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Tip } from "@/components/ui/tooltip";

interface NoteActionButtonsProps {
  isRawMode: boolean;
  onToggleRaw: (isRaw: boolean) => void;
  notePath?: string;
  noteTitle?: string;
  hasHeadings: boolean;
  isTocOpen: boolean;
  onToggleToc: () => void;
}

export function NoteActionButtons({
  isRawMode,
  onToggleRaw,
  notePath,
  noteTitle,
  hasHeadings,
  isTocOpen,
  onToggleToc,
}: NoteActionButtonsProps) {
  const [copied, setCopied] = useState(false);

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

  return (
    <div className="flex items-center">
      <div className="h-10 w-px bg-border" />

      <Tip label={`Table of Contents (${formatShortcut(bindingFor("toggle-toc")!)})`}><Button
        variant="ghost"
        className={cn(
          "h-10 w-10 rounded-none",
          isTocOpen && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary"
        )}
        aria-label="Table of Contents"
        onClick={onToggleToc}
        disabled={!hasHeadings}
      >
        <BookOpen className="h-4 w-4" />
      </Button></Tip>

      <div className="h-10 w-px bg-border" />

      <Button
        variant="ghost"
        className={cn(
          "h-10 w-10 rounded-none",
          isRawMode && "bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary"
        )}
        onClick={() => onToggleRaw(!isRawMode)}
        disabled={!notePath}
      >
        <IconSwap show={isRawMode ? "raw" : "rich"} icons={{ rich: <Code className="size-4" />, raw: <FileText className="size-4" /> }} />
      </Button>

      <div className="h-10 w-px bg-border" />

      <Button
        variant="ghost"
        className={cn(
          "h-10 w-10 rounded-none",
          copied && "bg-primary/10 text-primary"
        )}
        onClick={handleCopyMarkdown}
        disabled={!notePath}
      >
        <CopyIcon copied={copied} className="size-4" />
      </Button>
    </div>
  );
}