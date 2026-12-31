import { Ban, Brain, Check, ChevronDown, CircleAlert, Copy, FilePen, FilePlus, FileText, FolderInput, FolderPen, FolderPlus, Globe, Heading, Link2, ListTree, Loader2, PencilLine, Redo2, Search, ShieldQuestion, Sparkles, SquareTerminal, Trash2, Undo2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineSeparator } from "@/components/ui/separator";
import { Tip } from "@/components/ui/tooltip";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import { parseEdits } from "@/lib/assistantEdits";
import { exactTime, useMinuteClock, whenUpdated } from "@/lib/relativeTime";
import { useStore } from "@/store";
import { useNoteLookup } from "@/components/assistant/useNoteLookup";
import { approvalIsWaiting, type AnsweredPermission, type AppliedEdit, type ChatMessage, type ToolCall } from "@/store/assistant";
import { changedAnything, checkpointPaths, undoneCheckpointPaths, type TurnCheckpoint } from "@/lib/checkpoints";
import { describeChanges, describePermission, describeTool, type FriendlyLine, type TitleOf } from "@/lib/friendlyActivity";
import { useState } from "react";
import type { ToolDiff } from "@/lib/assistant";
import { diffCounts, lineDiff } from "@/lib/lineDiff";
import { relativeTo } from "@/lib/paths";
import type { ApprovalDecision } from "@/lib/assistantChanges";
import { invoke } from "@tauri-apps/api/core";

/** Native details keeps keyboard and screen-reader behavior; the icon follows its label. */
function DisclosureChevron() {
  return <ChevronDown className="assistant-disclosure-chevron" aria-hidden="true" />;
}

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
        {edit.changes > 1 && <span className="text-muted-foreground"><InlineSeparator />{edit.changes} changes</span>}
        {edit.skipped ? <span className="text-muted-foreground"><InlineSeparator />{edit.skipped} couldn't be placed</span> : null}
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
    : <Tip label="This note is no longer in the folder"><span className="assistant-ref-missing">{label}</span></Tip>;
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
        {edit.status === "undone" && <span className="text-muted-foreground"><InlineSeparator />undone</span>}
        {edit.error && <span className="text-muted-foreground"><InlineSeparator />{edit.error}</span>}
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

/** The open folder (null in a single-file window), and notes' current titles, for plain wording. */
function useNaming(): { root: string | null; titleOf: TitleOf; lookup: ReturnType<typeof useNoteLookup> } {
  const lookup = useNoteLookup();
  const target = useStore.getState().target;
  return { root: target?.kind === "folder" ? target.path : null, titleOf: (path) => lookup(path).title, lookup };
}

/** A plain line: its lead-in, then its notes by title (a link while the note is there), then its ending. */
function FriendlyText({ line, lookup }: { line: FriendlyLine; lookup: ReturnType<typeof useNoteLookup> }) {
  const names = line.notes.map((note, i) => note.path && lookup(note.path).exists
    ? <button key={i} type="button" className="assistant-edit-note" onClick={() => void useStore.getState().openNote(note.path!)}>{note.name}</button>
    : <span key={i} className="font-medium">{note.name}</span>);
  const count = names.length + (line.more ?? 0);
  const list = names.map((name, i) => <span key={i}>{i > 0 && (i === names.length - 1 && !line.more ? " and " : ", ")}{name}</span>);
  return <>{line.lead}{line.from && <> <span className="font-medium">{line.from}</span> →</>}{count > 0 && " "}{list}{line.more ? ` and ${line.more} more` : ""}{line.tail && ` ${line.tail}`}</>;
}

const FRIENDLY_ICONS: Record<FriendlyLine["kind"], typeof FileText> = {
  read: FileText, edit: FilePen, create: FilePlus, delete: Trash2, move: FolderInput, rename: PencilLine, retitle: Heading, links: Link2, search: Search, work: Sparkles, fetch: Globe,
};

/** A step in plain words while the agent works: "Reading Roadmap", "Running a command". */
function FriendlyToolLine({ tool, live }: { tool: ToolCall; live: boolean }) {
  const { root, titleOf, lookup } = useNaming();
  const line = describeTool(live ? tool : { ...tool, status: tool.status === "failed" ? "failed" : "completed" }, root, titleOf);
  if (!line) return null;
  const running = live && (tool.status === "pending" || tool.status === "in_progress" || !tool.status);
  const Icon = running ? Loader2 : tool.status === "failed" ? CircleAlert : FRIENDLY_ICONS[line.kind];
  return (
    <li className="assistant-tool" data-status={tool.status ?? "pending"}>
      <Icon className="assistant-edit-icon" data-spin={running ? "" : undefined} aria-hidden />
      <span className="min-w-0"><FriendlyText line={line} lookup={lookup} /></span>
    </li>
  );
}

/**
 * The agent asks before using one of its tools. The card says in plain words what it wants
 * ("The agent wants to delete Roadmap"); the exact command is one click away, since approving
 * what you can't see would be unsafe. Afterwards it stays as one line saying what was chosen.
 */
export function PermissionRequest({ card, running, onAnswer }: { card: AnsweredPermission; running: boolean; onAnswer: (optionId: string | null) => void }) {
  const { root, titleOf, lookup } = useNaming();
  const asks = describePermission(card, root, titleOf);
  if (card.answer || !running) {
    const label = card.answer ? (card.answer.allowed ? (/always/i.test(card.answer.name) ? "Always allowed" : "Allowed") : "Declined") : "Expired";
    return <p className="assistant-permission-done" data-allowed={card.answer?.allowed ? "" : undefined}>{label}: <FriendlyText line={asks} lookup={lookup} /></p>;
  }
  // Allowing first, as the agent ordered them; refusing last.
  const options = [...card.options].sort((a, b) => Number(a.kind.startsWith("reject")) - Number(b.kind.startsWith("reject")));
  // Codex embeds a raw command prefix in its persistent-approval label. Keep that scope
  // available for review with the command, rather than making it a paragraph-long button.
  const amendment = card.kind === "execute" && options.find((o) => o.id === "accept_execpolicy_amendment" && o.kind === "allow_always");
  const labels: Record<string, string> = amendment ? { allow_once: "Allow once", accept_execpolicy_amendment: "Allow similar commands", cancel: "Don't allow" } : {};
  return (
    <div className="assistant-approval" data-state="waiting" role="group" aria-label="Approve the agent's request">
      <p className="assistant-approval-title"><ShieldQuestion className="size-4 shrink-0" aria-hidden /><span>The agent wants to <FriendlyText line={asks} lookup={lookup} /></span></p>
      {(card.detail || amendment) && (
        <details className="assistant-tool-diff">
          <summary className="text-muted-foreground">{card.kind === "execute" ? "Show command" : "Show details"}<DisclosureChevron /></summary>
          {card.detail && <code className="assistant-permission-detail">{card.detail}</code>}
          {amendment && <p className="assistant-permission-detail">{amendment.name}</p>}
        </details>
      )}
      <div className="assistant-approval-actions">
        {options.map((option, i) => (
          <Button key={option.id} size="sm" variant={i === 0 ? "default" : option.kind.startsWith("reject") ? "ghost" : "outline"} onClick={() => onAnswer(option.id)}>{labels[option.id] ?? option.name}</Button>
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
          {created && <><InlineSeparator />new file</>}
          {counts ? <><InlineSeparator /><span data-kind="added">+{counts.added}</span> <span data-kind="removed">−{counts.removed}</span></> : !created && <><InlineSeparator />too large to show</>}
        </span>
        <DisclosureChevron />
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
        <span><ToolTitle title={tool.title || "Used a tool"} file={touched.length === 1 ? touched[0] : undefined} />{tool.status === "failed" && <span className="text-muted-foreground"><InlineSeparator />failed</span>}{unfinished && !live && <span className="text-muted-foreground"><InlineSeparator />not finished</span>}</span>
        {(touched.length > 1 || (touched.length === 1 && !namesFile(tool.title, touched[0]))) && <div className="assistant-tool-files">{touched.map((path) => <ToolFile key={path} path={path} />)}</div>}
        {tool.diffs?.map((diff) => <ToolDiffView key={diff.path} diff={diff} />)}
        {tool.output && (
          <details className="assistant-tool-diff">
            <summary className="text-muted-foreground">Output<DisclosureChevron /></summary>
            <pre className="assistant-tool-lines">{tool.output}</pre>
          </details>
        )}
      </div>
    </li>
  );
}

type SavedDiff = { before: string | null; after: string | null; large: boolean };

/** Load the checkpoint copies only when this note is opened for review. */
function CheckpointDiff({ id, path, label, undone, disabled, restoreError, onToggle }: { id: string; path: string; label: string; undone: boolean; disabled: boolean; restoreError?: string; onToggle: () => void }) {
  const [diff, setDiff] = useState<SavedDiff | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const lines = diff && !diff.large ? lineDiff(diff.before ?? "", diff.after ?? "") : null;
  const load = async () => {
    if (diff || loading) return;
    setLoading(true);
    setError("");
    try { setDiff(await invoke<SavedDiff>("checkpoint_review", { id, path })); }
    catch { setError("The saved comparison is no longer available."); }
    finally { setLoading(false); }
  };
  let comparison: React.ReactNode = null;
  if (diff && !lines) comparison = <p className="assistant-checkpoint-note">This note is too large to compare here.</p>;
  else if (diff && lines?.length === 0) comparison = <p className="assistant-checkpoint-note">No line differences to show.</p>;
  else if (lines) comparison = <pre className="assistant-tool-lines" aria-label={`Changes in ${path}`}>{lines.map((line, i) => (
    <span key={i} data-kind={line.kind}>{line.kind === "added" ? "+ " : line.kind === "removed" ? "− " : "  "}{line.text}{"\n"}</span>
  ))}</pre>;
  return (
    <details className="assistant-review-note" onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
      <summary><span>{label}{undone && <><InlineSeparator />undone</>}</span><DisclosureChevron /></summary>
      {loading && <p className="assistant-checkpoint-note" role="status">Loading comparison…</p>}
      {error && <p className="assistant-checkpoint-note" data-error="">{error}</p>}
      {comparison}
      {restoreError && <p className="assistant-checkpoint-note" data-error="" role="alert">{restoreError}</p>}
      <button type="button" className="assistant-review-undo" disabled={disabled} aria-label={`${undone ? "Redo" : "Undo"} changes to ${path}`} onClick={onToggle}>{undone ? "Redo this note" : "Undo this note"}</button>
    </details>
  );
}

function CheckpointReview({ checkpoint, onToggleEdits, onToggleNote, disabled }: { checkpoint: TurnCheckpoint; onToggleEdits: () => void; onToggleNote: (path: string) => void; disabled: boolean }) {
  const { summary } = checkpoint;
  const items = [
    ...(summary.retitled ?? []).map(({ path }) => ({ path, label: `Retitled ${path}` })),
    ...summary.changed.map((path) => ({ path, label: `Edited ${path}` })),
    ...summary.created.map((path) => ({ path, label: `Created ${path}` })),
    ...summary.deleted.map((path) => ({ path, label: `Deleted ${path}` })),
    ...summary.moved.map(([from, path]) => ({ path, label: `Moved ${from} → ${path}` })),
    ...(summary.relinked ?? []).map((path) => ({ path, label: `Updated links in ${path}` })),
  ];
  const undone = new Set(undoneCheckpointPaths(checkpoint));
  const mixed = undone.size > 0 && undone.size < checkpointPaths(summary).length;
  if (!items.length) return null;
  return (
    <details className="assistant-review">
      <summary>Review changes <span>({items.length})</span><DisclosureChevron /></summary>
      <p className="assistant-checkpoint-note">{mixed ? "Some changes have been undone." : checkpoint.state === "undone" ? "These changes were undone." : "These changes are saved in your notes."} Compare the turn’s before and after copies below.</p>
      {items.map(({ path, label }) => <CheckpointDiff key={path} id={checkpoint.id} path={path} label={label} undone={undone.has(path)} disabled={disabled} restoreError={checkpoint.errorPath === path ? checkpoint.error : undefined} onToggle={() => onToggleNote(path)} />)}
      <button type="button" className="assistant-review-undo" disabled={disabled} onClick={onToggleEdits}>{checkpoint.state === "undone" ? "Redo all changes" : "Undo all changes"}</button>
    </details>
  );
}

/**
 * What the turn changed, one plain line per note ("Edited Roadmap", "Renamed draft → final"), from
 * the checkpoint, so shell changes count too. Undo reverses them all; what it left alone is said.
 */
function CheckpointView({ checkpoint, onToggleEdits, onToggleNote, disabled }: { checkpoint: TurnCheckpoint; onToggleEdits: () => void; onToggleNote: (path: string) => void; disabled: boolean }) {
  const { summary, state, skipped, error } = checkpoint;
  const { titleOf, lookup } = useNaming();
  const undonePaths = new Set(undoneCheckpointPaths(checkpoint));
  const appliedLines = describeChanges(summary, titleOf, false);
  const undoneLines = describeChanges(summary, titleOf, true);
  const linePaths = [
    ...(summary.retitled ?? []).map(({ path }) => [path]),
    ...summary.changed.map((path) => [path]), ...summary.created.map((path) => [path]),
    ...summary.moved.map(([, to]) => [to]), ...summary.deleted.map((path) => [path]),
    ...((summary.relinked?.length ?? 0) ? [summary.relinked!] : []),
  ];
  const name = (path: string) => titleOf(path) || path.split("/").pop()!.replace(/\.(md|markdown|mdx)$/i, "");
  return (
    <div className="assistant-checkpoint" data-state={state}>
      {appliedLines.length > 0 && (
        <ul className="assistant-edits">
          {appliedLines.map((appliedLine, i) => {
            const paths = linePaths[i];
            const undone = paths.every((path) => undonePaths.has(path));
            const partlyUndone = !undone && paths.some((path) => undonePaths.has(path));
            const line = undone ? undoneLines[i] : appliedLine;
            const Icon = undone ? Undo2 : FRIENDLY_ICONS[line.kind];
            return (
              <li key={i} className="assistant-edit" data-status={undone ? "undone" : "applied"}>
                <Icon className="assistant-edit-icon" aria-hidden />
                <span className="min-w-0"><FriendlyText line={line} lookup={lookup} />{undone && <span className="text-muted-foreground"><InlineSeparator />undone</span>}{partlyUndone && <span className="text-muted-foreground"><InlineSeparator />some undone</span>}</span>
              </li>
            );
          })}
        </ul>
      )}
      <CheckpointReview checkpoint={checkpoint} onToggleEdits={onToggleEdits} onToggleNote={onToggleNote} disabled={disabled} />
      {summary.yours.length > 0 && <p className="assistant-checkpoint-note">You edited {summary.yours.map(name).join(", ")} while the agent worked; Undo leaves {summary.yours.length === 1 ? "it" : "them"} as you left {summary.yours.length === 1 ? "it" : "them"}.</p>}
      {skipped?.map(([path, reason]) => <p key={path} className="assistant-checkpoint-note">Left {name(path)} as is: {reason}.</p>)}
      {error && !checkpoint.errorPath && <p className="assistant-checkpoint-note" data-error="">{error}</p>}
    </div>
  );
}

/**
 * The answer's text with its steps where they happened. In plain view, steps show only while the
 * agent works (the summary covers what changed); with Details, each step shows as it was, with
 * its diffs and output.
 */
function Interleaved({ text, tools, live, detailed }: { text: string; tools: ToolCall[]; live: boolean; detailed: boolean }) {
  if (!detailed && !live) {
    // Adapters can send the next message directly after a tool, without a whitespace chunk.
    // Folding the step away must not glue the surrounding sentences together.
    const breaks = [...new Set(tools.map((tool) => tool.at))]
      .filter((at) => at > 0 && at < text.length && /[.!?…]["'”’)]?$/.test(text.slice(0, at)) && /\S/.test(text[at]))
      .sort((a, b) => b - a);
    for (const at of breaks) text = `${text.slice(0, at)}\n\n${text.slice(at)}`;
    return text.trim() ? <AssistantMarkdown text={text.trim()} /> : null;
  }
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
    ? <ul key={i} className="assistant-tools">{part.tools.map((tool) => detailed ? <ToolLine key={tool.id} tool={tool} live={live} /> : <FriendlyToolLine key={tool.id} tool={tool} live={live} />)}</ul>
    : part.text.trim() && <AssistantMarkdown key={i} text={part.text.trim()} />)}</>;
}

/** An agent's answer: plain text on the panel, with the notes it changed listed under it. */
export function AssistantAnswer({ message, running, copied, onCopy, onToggleEdits, onToggleNote = () => {}, undoDisabled = false, onApprove, onPermission, permissionsInComposer = false }: {
  message: ChatMessage;
  running: boolean;
  copied: boolean;
  onCopy: (text: string) => void;
  onToggleEdits: () => void;
  onToggleNote?: (path: string) => void;
  undoDisabled?: boolean;
  onApprove?: (decision: ApprovalDecision) => void;
  onPermission?: (requestId: string, optionId: string | null) => void;
  permissionsInComposer?: boolean;
}) {
  const now = useMinuteClock();
  const [details, setDetails] = useState(false);
  const { display } = parseEdits(message.text);
  const edits = message.edits ?? [];
  const checkpoint = message.checkpoint;
  // A turn with a checkpoint undoes as one; older chats undo their recorded changes.
  const undoable = checkpoint ? (changedAnything(checkpoint.summary) ? [checkpoint] : []) : edits.filter((e) => e.before !== undefined && e.after !== undefined && (e.status === "applied" || e.status === "undone"));
  const applied = checkpoint ? checkpoint.state === "applied" : edits.some((e) => e.status === "applied" && e.before !== undefined && e.after !== undefined);
  return (
    <article className="assistant-answer min-w-0">
      {message.tools?.length ? <Interleaved text={message.text} tools={message.tools} live={running} detailed={details} /> : display && <AssistantMarkdown text={display} />}
      {message.permissions?.filter((card) => !permissionsInComposer || card.answer || !running).map((card) => <PermissionRequest key={card.id} card={card} running={running} onAnswer={(option) => onPermission?.(card.id, option)} />)}
      {message.approval && <ApprovalCard approval={message.approval} waiting={approvalIsWaiting(message.id)} onAnswer={(decision) => onApprove?.(decision)} />}
      {checkpoint && <CheckpointView checkpoint={checkpoint} onToggleEdits={onToggleEdits} onToggleNote={onToggleNote} disabled={undoDisabled} />}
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
          {!!message.tools?.length && (
            <Tip label={details ? "Hide the agent's steps" : "Show each step the agent took, with commands and changes"}>
              <button type="button" className="assistant-action" aria-label={details ? "Hide details" : "Show details"} aria-pressed={details} onClick={() => setDetails((on) => !on)}><ListTree /></button>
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
