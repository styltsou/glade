import { syncStateLabel } from "@/lib/syncStatus";
import type { SyncState } from "@/types";

/** The state in words, for its pill. Three moving dots follow while it syncs. */
export const SyncStateLabel = ({ state }: { state: SyncState }) => <>
  {syncStateLabel(state)}
  {state === "syncing" && <span aria-hidden className="busy-dots"><i /><i /><i /></span>}
</>;
