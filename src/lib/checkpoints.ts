// Turn checkpoints, as the chat keeps and shows them. The snapshots live in the backend (checkpoint.rs).

/** What a turn changed in the notes folder (paths relative to it), from snapshots taken before and after it. */
export interface CheckpointSummary {
  changed: string[];
  created: string[];
  deleted: string[];
  moved: [string, string][];
  /** Notes the user edited during the turn: left out of Undo. */
  yours: string[];
  /** Notes whose links Glade updated because the turn moved notes they link to; Undo puts them back too. */
  relinked?: string[];
  /** Changed notes whose title changed (`edited`: more than the title did). Not also in `changed`. */
  retitled?: { path: string; from: string; to: string; edited: boolean }[];
}

/** A turn's checkpoint: whether its changes are in place or undone, and what Undo or Redo left alone. */
export interface TurnCheckpoint {
  id: string;
  state: "applied" | "undone";
  /** Paths individually undone, keyed by their path at the end of the turn. */
  undonePaths?: string[];
  summary: CheckpointSummary;
  skipped?: [string, string][];
  error?: string;
  errorPath?: string;
}

export function checkpointPaths(summary: CheckpointSummary): string[] {
  return [...new Set([
    ...summary.changed, ...summary.created, ...summary.deleted,
    ...summary.moved.map(([, to]) => to),
    ...(summary.retitled ?? []).map(({ path }) => path), ...(summary.relinked ?? []),
  ])];
}

/** Old saved chats only had a whole-turn state. */
export function undoneCheckpointPaths(checkpoint: TurnCheckpoint): string[] {
  return checkpoint.undonePaths ?? (checkpoint.state === "undone" ? checkpointPaths(checkpoint.summary) : []);
}

export function changedAnything(summary: CheckpointSummary): boolean {
  return summary.changed.length + summary.created.length + summary.deleted.length + summary.moved.length +
    (summary.retitled?.length ?? 0) + (summary.relinked?.length ?? 0) > 0;
}
