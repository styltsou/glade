import { CirclePause, CloudAlert, CloudCheck, CloudOff, RefreshCw, type LucideIcon } from "lucide-react";
import type { SyncState } from "@/types";
import { cn } from "@/lib/utils";

const ICONS: Record<SyncState, LucideIcon> = {
  syncing: RefreshCw,
  synced: CloudCheck,
  paused: CirclePause,
  offline: CloudOff,
  signed_out: CloudAlert,
  needs_review: CloudAlert,
  error: CloudAlert,
};

export function SyncStateIcon({ state, className }: { state: SyncState; className?: string }) {
  const Icon = ICONS[state];
  return <Icon aria-hidden data-sync-state={state} className={cn("size-4 shrink-0", state === "syncing" && "motion-safe:animate-spin", className)} />;
}
