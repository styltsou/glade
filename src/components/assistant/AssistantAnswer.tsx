import { Ban, Brain, Check, CircleAlert, Copy, FilePen, FilePlus, FileText, FolderInput, FolderPen, FolderPlus, Globe, Heading, Loader2, PencilLine, Redo2, Search, ShieldQuestion, SquareTerminal, Trash2, Undo2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import { parseEdits } from "@/lib/assistantEdits";
import { exactTime, useMinuteClock, whenUpdated } from "@/lib/relativeTime";
import { useStore } from "@/store";
import { useNoteLookup } from "@/components/assistant/useNoteLookup";
import { approvalIsWaiting, type AnsweredPermission, type AppliedEdit, type ChatMessage, type ToolCall } from "@/store/assistant";
import { changedAnything, type TurnCheckpoint } from "@/lib/checkpoints";
import type { ToolDiff } from "@/lib/assistant";
import { diffCounts, lineDiff } from "@/lib/lineDiff";
import { relativeTo } from "@/lib/paths";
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

const TOOL_ICONS: Record<string, typeof FileText> = {
  read: FileText, edit: FilePen, delete: Trash2, move: FolderInput, search: Search, execute: SquareTerminal, fetch: Globe, think: Brain,
};

/** A file a tool touched: a link that opens it when it is a note in the open folder, else its path. */
function ToolFile({ path, label }: { path: string; label?: string }) {
  const target = useStore.getState().target;
  const inside = target?.kind === "folder" ? relativeTo(target.path, path) ?? (path.startsWith("/") ? null : path) : null;
  if (inside && /\.(md|markdown|mdx)$/i.test(inside)) {
    return <button type="button" className="assistant-edit-note" onClick={() => void useStore.getState().openNote(inside)}>{label ?? inside}</button>;
  }
  return <span className="assistant-tool-path">{label ?? inside ?? path}</span>;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const namesFile = (title: string | undefined, path: string) => !!title && title.includes(fileName(path));

/** A tool call's title; when it names the one file the call touched, that name is the link to it. */
function ToolTitle({ title, file }: { title: string; file?: string }) {
  if (!file || !namesFile(title, file)) return <>{title}</>;
  const at = title.lastIndexOf(fileName(file));
  return <>{title.slice(0, at)}<ToolFile path={file} label={fileName(file)} />{title.slice(at + fileName(file).length)}</>;
}

/** One changed file: its link, line counts, and the changed lines with a little context. */
function ToolDiffView({ diff }: { diff: ToolDiff }) {
  const lines = diff.large ? null : lineDiff(diff.old ?? "", diff.new ?? "");
  const counts = lines && diffCounts(lines);
  const created = diff.created || (!diff.large && diff.old === null);
  return (
    <details className="assistant-tool-diff">
      <summary>
        <ToolFile path={diff.path} />
        <span className="assistant-tool-counts">
          {created && " · new file"}
          {counts ? <> · <span data-kind="added">+{counts.added}</span> <span data-kind="removed">−{counts.removed}</span></> : !created && " · too large to show"}
        </span>
      </summary>
      {lines && lines.length > 0 && (
        <pre className="assistant-tool-lines">{lines.map((line, i) => (
          <span key={i} data-kind={line.kind}>{line.kind === "added" ? "+ " : line.kind === "removed" ? "− " : "  "}{line.text}{"\n"}</span>
        ))}</pre>
      )}
    </details>
  );
}

/**
 * What a tool call did, where it happened in the answer: its title, the files it touched or
 * changed, and any output. A call still unfinished when the answer ended (declined, or the turn
 * was stopped) no longer spins.
 */
function ToolLine({ tool, live }: { tool: ToolCall; live: boolean }) {
  const unfinished = tool.status === "pending" || tool.status === "in_progress" || !tool.status;
  const running = live && unfinished;
  const Icon = running ? Loader2 : tool.status === "failed" ? CircleAlert : TOOL_ICONS[tool.kind ?? ""] ?? Wrench;
  const changed = new Set((tool.diffs ?? []).map((d) => d.path));
  const touched = (tool.locations ?? []).filter((path) => !changed.has(path));
  return (
    <li className="assistant-tool" data-status={tool.status ?? "pending"}>
      <Icon className="assistant-edit-icon" data-spin={running ? "" : undefined} aria-hidden />
      <div className="min-w-0 flex-1">
        <span><ToolTitle title={tool.title || "Used a tool"} file={touched.length === 1 ? touched[0] : undefined} />{tool.status === "failed" && <span className="text-muted-foreground"> · failed</span>}{unfinished && !live && <span className="text-muted-foreground"> · not finished</span>}</span>
        {(touched.length > 1 || (touched.length === 1 && !namesFile(tool.title, touched[0]))) && <div className="assistant-tool-files">{touched.map((path) => <ToolFile key={path} path={path} />)}</div>}
        {tool.diffs?.map((diff) => <ToolDiffView key={diff.path} diff={diff} />)}
        {tool.output && (
          <details className="assistant-tool-diff">
            <summary className="text-muted-foreground">Output</summary>
            <pre className="assistant-tool-lines">{tool.output}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Everything the turn changed in the folder, which Undo reverses as one, and what Undo left alone. */
function CheckpointView({ checkpoint }: { checkpoint: TurnCheckpoint }) {
  const { summary, state, skipped, error } = checkpoint;
  const rows: { path: string; to?: string; what: string }[] = [
    ...summary.changed.map((path) => ({ path, what: "edited" })),
    ...summary.created.map((path) => ({ path, what: "created" })),
    ...summary.deleted.map((path) => ({ path, what: "deleted" })),
    ...summary.moved.map(([path, to]) => ({ path, to, what: "moved" })),
  ];
  const total = rows.length;
  return (
    <div className="assistant-checkpoint" data-state={state}>
      {total > 0 && (
        <details>
          <summary>{state === "undone" ? `Undid changes to ${plural(total, "file")}` : `Changed ${plural(total, "file")}`}</summary>
          <ul className="assistant-checkpoint-list">
            {rows.map((row) => (
              <li key={`${row.what}:${row.path}`}>
                {row.what === "moved" ? <><ToolFile path={state === "undone" ? row.path : row.to!} /> <span className="text-muted-foreground">moved from {state === "undone" ? row.to : row.path}</span></>
                  : row.what === "deleted" || (row.what === "created" && state === "undone") ? <span className="assistant-tool-path">{row.path}</span>
                  : <ToolFile path={row.path} />}
                <span className="text-muted-foreground"> · {row.what}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {summary.yours.length > 0 && <p className="assistant-checkpoint-note">You edited {summary.yours.join(", ")} during the answer; Undo leaves {summary.yours.length === 1 ? "it" : "them"} as you left {summary.yours.length === 1 ? "it" : "them"}.</p>}
      {skipped?.map(([path, reason]) => <p key={path} className="assistant-checkpoint-note">Left {path} as is: {reason}.</p>)}
      {error && <p className="assistant-checkpoint-note" data-error="">{error}</p>}
    </div>
  );
}

/** The answer's text with its tool calls placed where they happened. */
function Interleaved({ text, tools, live }: { text: string; tools: ToolCall[]; live: boolean }) {
  const parts: ({ text: string } | { tools: ToolCall[] })[] = [];
  let cursor = 0;
  for (const tool of tools) {
    const at = Math.min(Math.max(tool.at, cursor), text.length);
    if (at > cursor) parts.push({ text: text.slice(cursor, at) });
    cursor = at;
    const last = parts[parts.length - 1];
    if (last && "tools" in last) last.tools.push(tool); else parts.push({ tools: [tool] });
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return <>{parts.map((part, i) => "tools" in part
    ? <ul key={i} className="assistant-tools">{part.tools.map((tool) => <ToolLine key={tool.id} tool={tool} live={live} />)}</ul>
    : part.text.trim() && <AssistantMarkdown key={i} text={part.text.trim()} />)}</>;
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
  const checkpoint = message.checkpoint;
  // A turn with a checkpoint undoes as one; older chats undo their recorded changes.
  const undoable = checkpoint ? (changedAnything(checkpoint.summary) ? [checkpoint] : []) : edits.filter((e) => e.before !== undefined && e.after !== undefined && (e.status === "applied" || e.status === "undone"));
  const applied = checkpoint ? checkpoint.state === "applied" : edits.some((e) => e.status === "applied" && e.before !== undefined && e.after !== undefined);
  return (
    <article className="assistant-answer min-w-0">
      {message.tools?.length ? <Interleaved text={message.text} tools={message.tools} live={running} /> : display && <AssistantMarkdown text={display} />}
      {message.permissions?.map((card) => <PermissionRequest key={card.id} card={card} running={running} onAnswer={(option) => onPermission?.(card.id, option)} />)}
      {message.approval && <ApprovalCard approval={message.approval} waiting={approvalIsWaiting(message.id)} onAnswer={(decision) => onApprove?.(decision)} />}
      {checkpoint && <CheckpointView checkpoint={checkpoint} />}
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
