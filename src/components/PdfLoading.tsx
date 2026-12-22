import { cn } from "@/lib/utils";

/**
 * The one loading state a PDF shows, from the viewer's code chunk loading
 * through the read and the document opening. A blank page whose message
 * fades in only once the wait is noticeable, so a quick open shows nothing.
 * It lives outside the lazy viewer chunk so the Suspense fallback can use it.
 */
export function PdfLoading({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading PDF" className={cn("flex flex-1 items-center justify-center bg-background", className)}>
      <span className="pdf-loading-text text-sm text-muted-foreground">Loading PDF…</span>
    </div>
  );
}
