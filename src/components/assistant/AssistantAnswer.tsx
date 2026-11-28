import { ArrowDownToLine, Check, CircleAlert, Copy, FilePen, Redo2, Undo2 } from "lucide-react";
import { Tip } from "@/components/ui/tooltip";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import { parseEdits } from "@/lib/assistantEdits";
import { useStore } from "@/store";
import type { AppliedEdit, ChatMessage } from "@/store/assistant";

function EditLine({ edit }: { edit: AppliedEdit }) {
  const open = () => { if (edit.path) void useStore.getState().openNote(edit.path); };
  const name = edit.path
    ? <button type="button" className="assistant-edit-note" onClick={open}>{edit.title}</button>
    : <span className="font-medium">{edit.title}</span>;
  if (edit.status === "failed") {
    return <li className="assistant-edit" data-status="failed"><CircleAlert className="assistant-edit-icon" aria-hidden /><span>Couldn't edit {name}: {edit.error}</span></li>;
  }
  return (
    <li className="assistant-edit" data-status={edit.status}>
      {edit.status === "applied" ? <FilePen className="assistant-edit-icon" aria-hidden /> : <Undo2 className="assistant-edit-icon" aria-hidden />}
      <span>
        {edit.status === "applied" ? "Edited " : "Undid the edit to "}{name}
        {edit.status === "applied" && edit.changes > 1 && <span className="text-muted-foreground"> · {edit.changes} changes</span>}
        {edit.error && <span className="text-muted-foreground"> · {edit.error}</span>}
      </span>
    </li>
  );
}

/** An agent's answer: plain text on the panel, with the notes it changed listed under it. */
export function AssistantAnswer({ message, running, copied, onCopy, onInsert, onToggleEdits }: {
  message: ChatMessage;
  running: boolean;
  copied: boolean;
  onCopy: (text: string) => void;
  onInsert: (text: string) => void;
  onToggleEdits: () => void;
}) {
  const { display } = parseEdits(message.text);
  const edits = message.edits ?? [];
  const undoable = edits.filter((e) => e.before !== undefined && e.status !== "failed");
  const applied = undoable.some((e) => e.status === "applied");
  return (
    <article className="assistant-answer min-w-0">
      {display && <AssistantMarkdown text={display} />}
      {edits.length > 0 && <ul className="assistant-edits">{edits.map((edit, i) => <EditLine key={`${i}:${edit.path}`} edit={edit} />)}</ul>}
      {message.state === "incomplete" && !running && <p className="mt-1.5 text-xs text-muted-foreground">Incomplete</p>}
      {display && !running && (
        <div className="assistant-answer-actions">
          <Tip label="Copy answer"><button type="button" className="assistant-icon size-7" aria-label="Copy answer" onClick={() => onCopy(display)}>{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}</button></Tip>
          {!edits.length && message.state !== "error" && <Tip label="Insert at cursor"><button type="button" className="assistant-icon size-7" aria-label="Insert at cursor" onClick={() => onInsert(display)}><ArrowDownToLine className="size-3.5" /></button></Tip>}
          {undoable.length > 0 && (
            <button type="button" className="assistant-edit-toggle" onClick={onToggleEdits}>
              {applied ? <><Undo2 className="size-3.5" />Undo</> : <><Redo2 className="size-3.5" />Redo</>}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
