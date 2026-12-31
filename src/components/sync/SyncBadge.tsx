import { Swap } from "@/components/sync/Morph";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { cn } from "@/lib/utils";
import type { SyncProviderId, SyncState } from "@/types";

type Look = "synced" | "syncing" | "waiting" | "paused" | "offline" | "error";
const LOOKS: Record<Look, string> = {
  synced: "bg-emerald-500",
  syncing: "bg-amber-500 motion-safe:animate-[pulse_1s_cubic-bezier(0.4,0,0.6,1)_infinite]",
  waiting: "bg-amber-500",
  // Hollow, to tell it from offline.
  paused: "border-[1.5px] border-muted-foreground",
  offline: "bg-muted-foreground",
  error: "bg-destructive",
};
const lookOf = (state: SyncState): Look => (state === "needs_review" ? "waiting" : state === "signed_out" ? "offline" : state);

/**
 * How the sync stands, in a colour. All its looks lie on top of each other and only fade, so one goes over into
 * the next from wherever it is, also from the middle of a pulse.
 */
function SyncDot({ state, className }: { state: SyncState; className?: string }) {
  const shown = lookOf(state);
  return (
    <span aria-hidden data-sync-state={state} className={cn("relative size-[7px] shrink-0", className)}>
      {(Object.keys(LOOKS) as Look[]).map((look) => (
        <span key={look} data-shown={look === shown || undefined} className="absolute inset-0 opacity-0 transition-opacity duration-150 ease-out data-shown:opacity-100">
          {/* Held still rather than ended: that would jump back to full. */}
          <span className={cn("block size-full rounded-full", LOOKS[look])} style={{ animationPlayState: look === shown ? undefined : "paused" }} />
        </span>
      ))}
    </span>
  );
}

/** The service's mark, with a dot for how the sync stands. */
export function SyncBadge({ provider, state }: { provider: SyncProviderId; state: SyncState }) {
  return (
    <span aria-hidden className="relative size-4 shrink-0">
      {/* A gap is cut out around the dot, so it stands free on any background. */}
      <span className="block size-4 [mask-image:radial-gradient(circle_5px_at_15px_1px,transparent_95%,black)]">
        <Swap id={provider} className="block" inner="block size-4"><ProviderIcon provider={provider} className="size-4" /></Swap>
      </span>
      <SyncDot state={state} className="absolute -top-[2.5px] -right-[2.5px]" />
    </span>
  );
}
