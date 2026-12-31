import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { cn } from "@/lib/utils";
import type { SyncProviderId, SyncState } from "@/types";

const DOTS: Record<SyncState, string> = {
  synced: "bg-emerald-500",
  syncing: "bg-amber-500 motion-safe:animate-pulse",
  // Hollow, to tell it from offline.
  paused: "border-[1.5px] border-muted-foreground",
  offline: "bg-muted-foreground",
  signed_out: "bg-amber-500",
  needs_review: "bg-amber-500",
  error: "bg-destructive",
};

/** How the sync stands, in a colour. */
export const SyncDot = ({ state, className }: { state: SyncState; className?: string }) =>
  <span aria-hidden data-sync-state={state} className={cn("size-[7px] shrink-0 rounded-full transition-colors duration-200", DOTS[state], className)} />;

/** The service's mark, with a dot for how the sync stands. */
export function SyncBadge({ provider, state }: { provider: SyncProviderId; state: SyncState }) {
  return (
    <span aria-hidden className="relative size-4 shrink-0">
      {/* A gap is cut out around the dot, so it stands free on any background. */}
      <span className="block size-4 [mask-image:radial-gradient(circle_5px_at_15px_1px,transparent_95%,black)]">
        <ProviderIcon provider={provider} className="size-4" />
      </span>
      <SyncDot state={state} className="absolute -top-[2.5px] -right-[2.5px]" />
    </span>
  );
}
