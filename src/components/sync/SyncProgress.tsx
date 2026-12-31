import { Tip } from "@/components/ui/tooltip";
import { syncedPart, syncProgress, syncSize } from "@/lib/syncStatus";
import { cn } from "@/lib/utils";
import type { SyncFolder } from "@/types";

/** How far a sync is, with the megabytes in a tooltip. Most syncs take a blink, so it is laid over free space and moves nothing. */
export function SyncProgress({ folder, side, className }: { folder: SyncFolder; side?: "top" | "bottom"; className?: string }) {
  const part = syncedPart(folder);
  if (part === null) return null;
  const size = syncSize(folder);
  return (
    <Tip label={size} side={side}>
      {/* Taller than the bar, so it is easy to point at. */}
      <div
        role="progressbar"
        aria-label="Sync progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(part * 100)}
        aria-valuetext={[syncProgress(folder), size].filter(Boolean).join(", ")}
        className={cn("absolute py-1", className)}
      >
        <div data-slot="progress" className="relative h-1 overflow-hidden rounded-full bg-muted">
          {/* Told twice a second, and slid evenly from one to the next. */}
          <div data-slot="progress-fill" className="h-full rounded-full bg-primary transition-transform duration-500 ease-linear motion-reduce:transition-none" style={{ transform: `translateX(${part ? (part - 1) * 100 : -102}%)` }} />
        </div>
      </div>
    </Tip>
  );
}
