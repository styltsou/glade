import { Ban, Check, CircleAlert, Copy, FilePen, FilePlus, FolderInput, FolderPen, FolderPlus, Heading, PencilLine, Redo2, ShieldQuestion, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import { parseEdits } from "@/lib/assistantEdits";
import { exactTime, useMinuteClock, whenUpdated } from "@/lib/relativeTime";
import { useStore } from "@/store";
import { useNoteLookup } from "@/components/assistant/useNoteLookup";
import { approvalIsWaiting, type AnsweredPermission, type AppliedEdit, type ChatMessage } from "@/store/assistant";
import type { ApprovalDecision } from "@/lib/assistantChanges";

/** What one change says in the chat, and which icon it carries. */
function describeEdit(edit: AppliedEdit, link: (label: string, path?: string) => React.ReactNode, current: (path: string) => string | undefined) {
  const opens = edit.path;
  if (edit.kind === "move") {
    const name = edit.target === "folder" ? <span className="font-medium">{edit.title}</span> : link(current(edit.path) ?? edit.title, opens);
    return { Icon: FolderInput, failed: "move", text: <>Moved {name} to {edit.after ? <span className="font-medium">{edit.after}</span> : "the top level"}</> };
  }
  if (edit.kind === "create") {
    if (edit.target === "folder") return { Icon: FolderPlus, failed: "create the folder", text: <>Created folder <span className="font-medium">{edit.path || edit.title}</span></> };
    return { Icon: FilePlus, failed: "create", text: <>Created {link(current(edit.path) ?? edit.title, edit.path)}</> };
  }
  if (edit.kind === "delete") {
    return { Icon: Trash2, failed: "delete", text: edit.status === "undone" ? <>Restored <span className="font-medium">{edit.title}</span> from the trash</> : <>Deleted <span className="font-medium">{edit.title}</span> (in the system trash)</> };
  }
  switch (edit.kind === "rename" ? edit.target : "edit") {
    case "title": return { Icon: Heading, failed: "retitle", text: <>Retitled {edit.before} → {link(edit.after ?? edit.title, opens)}</> };
    case "file": return { Icon: PencilLine, failed: "rename", text: <>Renamed file {edit.before} → {link(edit.after ?? edit.title, opens)}</> };
    case "folder": return { Icon: FolderPen, failed: "rename the folder", text: <>Renamed folder {edit.before} → <span className="font-medium">{edit.after}</span></> };
    default: return {
      Icon: FilePen,
      failed: "edit",
      text: <>
        Edited {link(current(edit.path) ?? edit.title, edit.path)}
        {edit.changes > 1 && <span className="text-muted-foreground"> · {edit.changes} changes</span>}
        {edit.skipped ? <span className="text-muted-foreground"> · {edit.skipped} couldn't be placed</span> : null}
      </>,
    };
  }
}

function EditLine({ edit }: { edit: AppliedEdit }) {
  const lookup = useNoteLookup();
  // A note that is gone stays named, but can no longer be opened.
  const link = (label: string, path?: string) => !path
    ? <span className="font-medium">{label}</span>
    : lookup(path).exists
    ? <button type="button" className="assistant-edit-note" onClick={() => void useStore.getState().openNote(path)}>{label}</button>
    : <span className="assistant-ref-missing" title="This note is no longer in the folder">{label}</span>;
  if (edit.status === "declined") {
    return <li className="assistant-edit" data-status="declined"><Ban className="assistant-edit-icon" aria-hidden /><span>Not allowed: {edit.title}</span></li>;
  }
  const { Icon, failed, text } = describeEdit(edit, link, (path) => lookup(path).title);
  if (edit.status === "failed") {
    return <li className="assistant-edit" data-status="failed"><CircleAlert className="assistant-edit-icon" aria-hidden /><span>Couldn't {failed} {link(edit.title, !edit.kind || edit.kind === "edit" ? edit.path : undefined)}: {edit.error}</span></li>;
  }
  return (
    <li className="assistant-edit" data-status={edit.status}>
      {edit.status === "applied" ? <Icon className="assistant-edit-icon" aria-hidden /> : <Undo2 className="assistant-edit-icon" aria-hidden />}
      <span>
        {text}
        {edit.status === "undone" && <span className="text-muted-foreground"> · undone</span>}
        {edit.error && <span className="text-muted-foreground"> · {edit.error}</span>}
      </span>
    </li>
  );
}

const DECIDED: Record<ApprovalDecision, string> = {
  once: "Allowed once",
  chat: "Allowed for the rest of this chat",
  always: "Always allowed. You can change this in Settings → AI.",
  deny: "Not allowed",
};

/** File actions waiting for a yes: allow once, for this chat, always, or not at all. */
function ApprovalCard({ approval, waiting, onAnswer }: { approval: NonNullable<ChatMessage["approval"]>; waiting: boolean; onAnswer: (decision: ApprovalDecision) => void }) {
  const decided = approval.decision;
  const state = decided ?? (waiting ? "waiting" : "expired");
  return (
    <div className="assistant-approval" data-state={state} role={waiting && !decided ? "group" : undefined} aria-label="Approve file changes">
      <p className="assistant-approval-title">
        {state === "waiting" && <ShieldQuestion className="size-4 shrink-0" aria-hidden />}
        {decided ? DECIDED[decided] : waiting ? "Allow these changes?" : "This request expired. Ask again to make these changes."}
      </p>
      {!decided && (
        <ul className="assistant-approval-list">
          {approval.requests.map((request, i) => <li key={i}>{request.label}</li>)}
        </ul>
      )}
      {!decided && waiting && (
        <div className="assistant-approval-actions">
          <Button size="sm" autoFocus onClick={() => onAnswer("once")}>Allow once</Button>
          <Button size="sm" variant="outline" onClick={() => onAnswer("chat")}>Allow for this chat</Button>
          <Tip label="Allow this kind of change in every chat. Settings → AI can take it back.">
            <Button size="sm" variant="outline" onClick={() => onAnswer("always")}>Always allow</Button>
          </Tip>
          <Button size="sm" variant="ghost" onClick={() => onAnswer("deny")}>Don't allow</Button>
        </div>
      )}
    </div>
  );
}

/**
 * The agent asks before using one of its tools. While it waits, the card offers the agent's own
 * choices (allow once, always, reject…); afterwards it stays as one line saying what was chosen.
 */
function PermissionRequest({ card, running, onAnswer }: { card: AnsweredPermission; running: boolean; onAnswer: (optionId: string | null) => void }) {
  if (card.answer || !running) {
    const label = card.answer ? (card.answer.allowed ? `${card.answer.name}:` : "Declined:") : "Expired:";
    return <p className="assistant-permission-done" data-allowed={card.answer?.allowed ? "" : undefined}>{label} {card.title}</p>;
  }
  // Allowing first, as the agent ordered them; refusing last.
  const options = [...card.options].sort((a, b) => Number(a.kind.startsWith("reject")) - Number(b.kind.startsWith("reject")));
  return (
    <div className="assistant-approval" data-state="waiting" role="group" aria-label="Approve the agent's request">
      <p className="assistant-approval-title"><ShieldQuestion className="size-4 shrink-0" aria-hidden />{card.title}</p>
      {card.detail && <code className="assistant-permission-detail">{card.detail}</code>}
      {card.locations.length > 0 && <ul className="assistant-approval-list">{card.locations.map((path) => <li key={path}>{path}</li>)}</ul>}
      <div className="assistant-approval-actions">
        {options.map((option, i) => (
          <Button key={option.id} size="sm" autoFocus={i === 0} variant={i === 0 ? "default" : option.kind.startsWith("reject") ? "ghost" : "outline"} onClick={() => onAnswer(option.id)}>{option.name}</Button>
        ))}
        {!options.some((o) => o.kind.startsWith("reject")) && <Button size="sm" variant="ghost" onClick={() => onAnswer(null)}>Don't allow</Button>}
      </div>
    </div>
  );
}

/** An agent's answer: plain text on the panel, with the notes it changed listed under it. */
export function AssistantAnswer({ message, running, copied, onCopy, onToggleEdits, onApprove, onPermission }: {
  message: ChatMessage;
  running: boolean;
  copied: boolean;
  onCopy: (text: string) => void;
  onToggleEdits: () => void;
  onApprove?: (decision: ApprovalDecision) => void;
  onPermission?: (requestId: string, optionId: string | null) => void;
}) {
  const now = useMinuteClock();
  const { display } = parseEdits(message.text);
  const edits = message.edits ?? [];
  const undoable = edits.filter((e) => e.before !== undefined && e.after !== undefined && (e.status === "applied" || e.status === "undone"));
  const applied = undoable.some((e) => e.status === "applied");
  return (
    <article className="assistant-answer min-w-0">
      {display && <AssistantMarkdown text={display} />}
      {message.permissions?.map((card) => <PermissionRequest key={card.id} card={card} running={running} onAnswer={(option) => onPermission?.(card.id, option)} />)}
      {message.approval && <ApprovalCard approval={message.approval} waiting={approvalIsWaiting(message.id)} onAnswer={(decision) => onApprove?.(decision)} />}
      {edits.length > 0 && <ul className="assistant-edits">{edits.map((edit, i) => <EditLine key={`${i}:${edit.path}`} edit={edit} />)}</ul>}
      {message.state === "incomplete" && !running && <p className="mt-1.5 text-[13px] text-muted-foreground">Incomplete</p>}
      {(display || undoable.length > 0) && !running && (
        <div className="assistant-answer-actions">
          {display && <Tip label={copied ? "Copied" : "Copy answer"}><button type="button" className="assistant-action" aria-label="Copy answer" onClick={() => onCopy(display)}>{copied ? <Check /> : <Copy />}</button></Tip>}
          {undoable.length > 0 && (
            <Tip label={applied ? "Undo the changes to the notes" : "Redo the changes to the notes"}>
              <button type="button" className="assistant-action" aria-label={applied ? "Undo changes" : "Redo changes"} onClick={onToggleEdits}>{applied ? <Undo2 /> : <Redo2 />}</button>
            </Tip>
          )}
          {message.at && (
            <Tip label={exactTime(message.at)}>
              <time className="assistant-answer-time" tabIndex={0} dateTime={new Date(message.at).toISOString()}>{whenUpdated(message.at, now)}</time>
            </Tip>
          )}
        </div>
      )}
    </article>
  );
}
