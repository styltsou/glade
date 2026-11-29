// Turn checkpoints, as the chat keeps and shows them. The snapshots live in the backend (checkpoint.rs).

/** What a turn changed in the notes folder (paths relative to it), from snapshots taken before and after it. */
export interface CheckpointSummary {
  changed: string[];
  created: string[];
  deleted: string[];
  moved: [string, string][];
  /** Notes the user edited during the turn: left out of Undo. */
  yours: string[];
}

/** A turn's checkpoint: whether its changes are in place or undone, and what Undo or Redo left alone. */
export interface TurnCheckpoint {
  id: string;
  state: "applied" | "undone";
  summary: CheckpointSummary;
  skipped?: [string, string][];
  error?: string;
}

export function changedAnything(summary: CheckpointSummary): boolean {
  return summary.changed.length + summary.created.length + summary.deleted.length + summary.moved.length > 0;
}
