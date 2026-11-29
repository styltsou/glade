import { relocatePath } from "@/lib/fileChanges";

export interface NoteMove { scope: string; from: string; to: string }

const listeners = new Set<(move: NoteMove) => void>();

/** Internal references always follow a move, independently of the offer to rewrite note links. */
export function notifyNoteMove(move: NoteMove): void {
  if (move.from !== move.to) for (const listener of listeners) listener(move);
}

export function onNoteMove(listener: (move: NoteMove) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function movedScope(scope: string, move: NoteMove): string {
  if (scope !== move.scope || !scope.startsWith("file:")) return scope;
  return `file:${relocatePath(scope.slice(5), move.from, move.to)}`;
}
