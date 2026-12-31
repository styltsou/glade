import { RefreshCw } from "lucide-react";
import { Swap } from "@/components/sync/Morph";
import { syncStateLabel, syncStateTone } from "@/lib/syncStatus";
import type { SyncState } from "@/types";

/** How the sync stands, in words, with a turning sign while it is going on. Its color fades along (assistant.css). */
export const SyncPill = ({ state }: { state: SyncState }) => (
  <Swap id={state} role="status" aria-live="polite" className="assistant-agent-state overflow-hidden" inner="inline-flex items-center gap-1 align-top" data-tone={syncStateTone(state)}>
    {state === "syncing" && <RefreshCw aria-hidden className="size-2.5 shrink-0 stroke-[2.75] motion-safe:animate-spin" />}
    {syncStateLabel(state)}
  </Swap>
);
