import { timeAgo } from "@/lib/relativeTime";
import type { SyncFolder, SyncPreview, SyncProvider, SyncState } from "@/types";

const LABELS: Record<SyncState, string> = {
  syncing: "Syncing…",
  synced: "Synced",
  paused: "Paused",
  offline: "Offline",
  signed_out: "Signed out",
  needs_review: "Needs review",
  error: "Couldn't sync",
};
export const syncStateLabel = (state: SyncState) => LABELS[state];
/** The color of its pill (assistant.css). Without one it is gray. */
export const syncStateTone = (state: SyncState) =>
  state === "synced" ? "ready" : state === "syncing" ? "busy" : state === "error" ? "error" : state === "needs_review" ? "attention" : undefined;

/** The service connected in place of the folder's own, if so: it moves there (`useSyncMove`). */
export const syncsElsewhere = (folder: SyncFolder, providers: SyncProvider[]): SyncProvider | undefined =>
  providers.find((p) => p.id === folder.provider)?.account ? undefined : providers.find((p) => p.account && p.configured);

/** A folder still set up with the service used before, as it is to show: already with the new one, where it is being set up. */
export function onItsWay(folder: SyncFolder, providers: SyncProvider[], move: { merge?: unknown; error?: string } | null): SyncFolder {
  const next = syncsElsewhere(folder, providers);
  if (!next) return folder;
  if (folder.state === "paused") return { ...folder, provider: next.id };
  const state = move?.merge ? "needs_review" : move?.error ? "error" : "syncing";
  const message = move?.merge ? `${next.name} already has a folder of this name, with other files. Nothing is changed until you choose.` : move?.error ?? null;
  return { ...folder, provider: next.id, state, message, stuck: false, last_synced: null, progress: null, deletions: null, skipped: [] };
}

/** What syncing by hand is called, where there is a reason to: it syncs by itself. Offline nothing went wrong, changes only wait. */
export const syncByHand = (state: SyncState) => (state === "error" ? "Try again" : state === "offline" ? "Sync now" : null);

/** What there is to say about the state, where its name doesn't say it all. */
export const syncNote = ({ state, message }: SyncFolder): string | null =>
  state === "error" || state === "signed_out" || state === "needs_review" ? message : null;

export const countFiles = (count: number) => (count === 1 ? "1 file" : `${count} files`);

/** "12 of 40 files", once a pass knows how many it moves. */
export function syncProgress({ state, progress }: SyncFolder): string | null {
  return state === "syncing" && progress ? `${progress.done} of ${countFiles(progress.total)}` : null;
}

/** From 0 to 1, by size where anything goes up or down. Null when there is nothing to show. */
export function syncedPart({ state, progress }: SyncFolder): number | null {
  if (state !== "syncing" || !progress) return null;
  const { done, total, bytes, total_bytes } = progress;
  return total_bytes ? Math.min(bytes / total_bytes, 1) : total ? done / total : null;
}

/** "99 of 154 MB", both in the unit of the whole. Null when nothing goes up or down. */
export function syncSize({ progress }: SyncFolder): string | null {
  if (!progress?.total_bytes) return null;
  const { bytes, total_bytes } = progress;
  const [size, unit] = total_bytes >= 1e9 ? [1e9, "GB"] : total_bytes >= 1e6 ? [1e6, "MB"] : [1e3, "KB"];
  const digits = total_bytes / size < 10 ? 1 : 0;
  return `${(bytes / size).toFixed(digits)} of ${(total_bytes / size).toFixed(digits)} ${unit}`;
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
    paused: "paused",
    offline: last ? `offline, last synced ${last}` : "offline",
    signed_out: "signed out",
    needs_review: "needs review",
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

/** Why a sync stopped to ask, in a few words. */
export const reviewReason = ({ deletions }: SyncFolder, provider: string): string =>
  deletions ? `${countFiles(deletions.here + deletions.there)} would be deleted` : `${provider} already has this folder`;

/** What a sync that stopped to ask would delete. */
export function reviewText({ deletions }: SyncFolder, provider: string): string {
  const { here, there } = deletions ?? { here: 0, there: 0 };
  const sides = [here && `${countFiles(here)} on this computer`, there && `${here ? there : countFiles(there)} in ${provider}`].filter(Boolean);
  return `This sync would delete ${sides.join(" and ") || "many files"}. Nothing is deleted until you choose.`;
}
