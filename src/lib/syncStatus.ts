import { timeAgo } from "@/lib/relativeTime";
import type { SyncFolder, SyncPreview, SyncState } from "@/types";

const LABELS: Record<SyncState, string> = {
  syncing: "Syncing…",
  synced: "Synced",
  offline: "Offline",
  signed_out: "Signed out",
  needs_review: "Waiting for your answer",
  error: "Couldn't sync",
};
export const syncStateLabel = (state: SyncState) => LABELS[state];

/** States that stay until the user does something. */
export const needsUser = (state: SyncState) => state === "signed_out" || state === "needs_review" || state === "error";

export const countFiles = (count: number) => (count === 1 ? "1 file" : `${count} files`);

/** "12 of 40 files", once a pass knows how many it moves. */
export function syncProgress({ state, progress }: SyncFolder): string | null {
  return state === "syncing" && progress ? `${progress.done} of ${countFiles(progress.total)}` : null;
}

export const lastSynced = ({ last_synced }: SyncFolder, now: number): string | null =>
  last_synced && timeAgo(Date.parse(last_synced), now);

/** All of it in a line: "Google Drive: synced 2 minutes ago". */
export function syncSummary(folder: SyncFolder, provider: string, now: number): string {
  const last = lastSynced(folder, now);
  const progress = syncProgress(folder);
  const state: Record<SyncState, string> = {
    syncing: progress ? `syncing ${progress}` : "syncing",
    synced: last ? `synced ${last}` : "synced",
    offline: last ? `offline, last synced ${last}` : "offline",
    signed_out: "signed out",
    needs_review: "waiting for your answer",
    error: "couldn't sync",
  };
  return `${provider}: ${state[folder.state]}`;
}

/** Whether both sides hold files that aren't all the same, so that syncing them mixes two folders. */
export const mergesFolders = ({ same, only_here, only_there, newer_here, newer_there }: SyncPreview) => {
  const both = same + newer_here + newer_there;
  return both + only_here > 0 && both + only_there > 0 && only_here + only_there + newer_here + newer_there > 0;
};

/** What a merge does, a line for each kind of file. */
export function mergeLines({ only_here, only_there, newer_here, newer_there }: SyncPreview, provider: string): string[] {
  const differ = newer_here + newer_there;
  const kept = [newer_here && `${newer_here} from this computer`, newer_there && `${newer_there} from ${provider}`].filter(Boolean).join(", ");
  return [
    only_there && `${countFiles(only_there)} only in ${provider}: copied to this computer.`,
    only_here && `${countFiles(only_here)} only on this computer: copied to ${provider}.`,
    differ && `${countFiles(differ)} different on each side: the later change is kept (${kept}). The other version can be recovered for 30 days.`,
  ].filter((line) => typeof line === "string");
}

/** What a sync that stopped to ask would delete. */
export function reviewText({ deletions }: SyncFolder, provider: string): string {
  const { here, there } = deletions ?? { here: 0, there: 0 };
  const sides = [here && `${countFiles(here)} on this computer`, there && `${here ? there : countFiles(there)} in ${provider}`].filter(Boolean);
  return `This sync would delete ${sides.join(" and ") || "many files"}. Nothing is deleted until you choose.`;
}
