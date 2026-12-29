import { useEffect, useMemo, useState } from "react";
import { renderExcerpt } from "@/lib/noteExcerpt";
import { loadMath, mathReady } from "@/lib/renderMath";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";

/** The start of a note, formatted as in the editor. Nothing in it can be clicked. */
export function NoteExcerpt({ text, notePath, className }: {
  text: string;
  /** Lets the note's own pictures show; without it they are their description. */
  notePath?: string;
  className?: string;
}) {
  const [ready, setReady] = useState(mathReady);
  // A changed picture on disk gets a new address.
  const assets = useStore((s) => s.assetsVersion);
  const html = useMemo(() => renderExcerpt(text, notePath), [text, notePath, ready, assets]);
  const waiting = !ready && html.includes("data-math");
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    void loadMath().then(() => { if (!gone) setReady(true); }, () => {});
    return () => { gone = true; };
  }, [waiting]);
  return <div className={cn("note-excerpt", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
