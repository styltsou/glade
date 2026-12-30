import { Skeleton } from "@/components/ui/skeleton";
import { BoardSkeleton } from "@/components/board/BoardSkeleton";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { useIsBoard } from "@/components/FileIcon";
import { PaneProvider } from "@/components/editor/PaneContext";
import { BookOpen, Copy, Info, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function EditorSkeleton({ path }: { path?: string | null }) {
  const board = useIsBoard(path);
  const parent = path?.split("/").slice(0, -1).join("/") || null;
  return (
    <PaneProvider value={{ path: path ?? null }}>
    <div className="@container/pane flex flex-col flex-1 h-full min-w-0 bg-background overflow-hidden" aria-busy="true" aria-label={board ? "Loading board" : "Loading note"}>
      <div className="flex h-10 shrink-0 items-center justify-between select-none">
        <div className="flex items-center pl-3 h-full min-w-0">
          {path && <Breadcrumbs path={parent} file={path} />}
        </div>
        <div className="flex items-center gap-1 h-full shrink-0 text-muted-foreground self-center -mt-px pr-1">
          {!board && <Button variant="ghost" size="icon-sm" disabled aria-label="Table of contents"><BookOpen className="h-4 w-4" /></Button>}
          <Button variant="ghost" size="icon-sm" disabled aria-label="Links"><Link2 className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon-sm" disabled aria-label="Copy as Markdown"><Copy className="h-4 w-4" /></Button>
          {board && (
            <Button variant="ghost" size="sm" disabled aria-label="Note details" className="h-7 gap-1.5 px-2 text-xs">
              <Info className="size-3.5" />
              Details
            </Button>
          )}
        </div>
      </div>
      {board ? <BoardSkeleton /> : (
      <div className="flex flex-1 overflow-auto px-10 py-8">
        <div className="flex flex-col w-full max-w-[750px] mx-auto gap-3">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-5/6" />
          <Skeleton className="h-5 w-4/5" />
          <div className="h-6" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-5/6" />
          <div className="h-6" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      </div>
      )}
    </div>
    </PaneProvider>
  );
}
