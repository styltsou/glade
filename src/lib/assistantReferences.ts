import { relocatePath } from "@/lib/fileChanges";
import { movedScope, type NoteMove } from "@/lib/noteMoves";
import type { Conversation } from "@/store/assistant";

export interface ChatReference { path: string; title: string; folder?: boolean; external?: boolean }

/** Keep historical wording and content, but follow the files that the chat can open or undo. */
export function relocateChat(chat: Conversation, move: NoteMove): Conversation {
  const pathNow = (path: string) => relocatePath(path, move.from, move.to);
  return {
    ...chat,
    queue: chat.queue?.map((item) => ({
      ...item,
      context: item.context.map((snapshot) => ({ ...snapshot, scope: movedScope(snapshot.scope, move), path: snapshot.path.startsWith("attachment:") ? snapshot.path : pathNow(snapshot.path) })),
      references: item.references.map((reference) => ({ ...reference, path: reference.external ? reference.path : pathNow(reference.path) })),
    })),
    messages: chat.messages.map((message) => {
      let references = message.references;
      // Older chats can recover note chips when each label has one snapshot.
      if (!references && message.context?.length === message.snapshots?.length) {
        references = message.snapshots?.map((snapshot) => ({ path: snapshot.path ?? "", title: snapshot.note, external: !snapshot.path }));
      }
      return {
        ...message,
        snapshots: message.snapshots?.map((snapshot) => ({ ...snapshot, path: snapshot.path ? pathNow(snapshot.path) : undefined })),
        references: references?.map((reference) => ({ ...reference, path: reference.external ? reference.path : pathNow(reference.path) })),
        edits: message.edits?.map((edit) => ({ ...edit, path: pathNow(edit.path) })),
      };
    }),
  };
}
