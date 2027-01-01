import { useEffect, useId, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tip } from "@/components/ui/tooltip";
import { ActionButton, ErrorLine, PANEL_ACTIONS, PanelError, Row, Section, useAttempt } from "@/components/SettingsParts";
import { Swap } from "@/components/sync/Morph";
import { AGENTS_CHANGED, rescanAgents, type AgentInfo, type AssistantConfig } from "@/lib/assistantAgents";
import { AgentList, LookAgain } from "@/components/assistant/AgentList";
import { confirmDialog } from "@/components/ConfirmDialog";
import { useAssistant } from "@/store/assistant";
import type { ApprovalKind } from "@/lib/assistantEdits";

const ALLOWED_LABELS: Record<ApprovalKind, string> = {
  rename: "Renaming files and folders",
  move: "Moving files and folders",
  delete: "Deleting files and folders",
};

/** Settings → AI: the agents, what they may do, and the saved chats. */
export function AssistantSettings() {
  const alwaysAllowed = useAssistant((s) => s.alwaysAllowed);
  const [config, setConfig] = useState<AssistantConfig>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = () => void invoke<AssistantConfig>("assistant_get_config")
      .then((value) => { if (active) { setConfig(value); setError(""); } })
      .catch((cause) => { if (active) setError(String(cause)); });
    load();
    window.addEventListener(AGENTS_CHANGED, load);
    return () => { active = false; window.removeEventListener(AGENTS_CHANGED, load); };
  }, []);

  async function save(next: AssistantConfig) {
    await invoke("assistant_save_config", { config: next });
    setConfig(next);
    // Whether an agent is found depends on the runtime chosen for it.
    void rescanAgents().catch(() => {});
  }

  return (
    <div aria-label="AI settings" className="flex flex-col gap-8">
      <Section
        heading="Agents"
        description="An agent works in your open notes folder with its own tools. What it reads is sent to its own model service, through your account there."
        action={<LookAgain />}
      >
        <AgentList
          selected={config ? config.agent : error ? null : undefined}
          onSelect={(agent) => save({ agent, executable: "" })}
          options={(agent, done) => <AgentOptions agent={agent} config={config} onSave={save} onDone={done} />}
        />
        <ErrorLine className="pt-2">{error}</ErrorLine>
      </Section>

      <Section
        heading="Permissions"
        description="The mode you pick in the chat decides when an agent asks first. Some modes allow commands, moves and deletions inside your notes folder without asking."
      >
        {alwaysAllowed.map((kind) => (
          <Row key={kind} label={ALLOWED_LABELS[kind]} hint="Allowed in older chats without asking.">
            <Button variant="outline" size="sm" aria-label={`Ask again before ${ALLOWED_LABELS[kind].toLowerCase()}`} onClick={() => useAssistant.getState().revokeAlwaysAllowed(kind)}>Ask again</Button>
          </Row>
        ))}
      </Section>

      <SavedChats />
    </div>
  );
}

function SavedChats() {
  const [cleared, setCleared] = useState(false);
  const { busy, error, attempt } = useAttempt();
  const clear = async () => {
    const yes = await confirmDialog({
      title: "Delete all chats?",
      message: "Every saved assistant chat, in every folder, is deleted from this device. This cannot be undone. Your notes are not affected.",
      confirmLabel: "Delete all chats",
      destructive: true,
    });
    if (yes) await attempt(async () => { await useAssistant.getState().clearChats(); setCleared(true); });
  };
  return (
    <Section heading="Chats">
      <Row label="Saved chats" hint={<Swap id={String(cleared)} className="block" inner="block">{cleared ? "All chats were deleted." : "Kept on this device, per folder. Open them from the history button in the chat."}</Swap>}>
        <ActionButton variant="destructive-outline" busy={busy} onClick={() => void clear()}>Clear all</ActionButton>
      </Row>
      <ErrorLine className="pb-2">{error}</ErrorLine>
    </Section>
  );
}

/** What is rarely needed about an agent. Saving starts it once, to see that it still answers. */
function AgentOptions({ agent, config, onSave, onDone }: { agent: AgentInfo; config?: AssistantConfig; onSave: (next: AssistantConfig) => Promise<void>; onDone: () => void }) {
  const { id, name } = agent;
  const saved = config?.agent === id ? config : { agent: id, executable: "" };
  const [executable, setExecutable] = useState(saved.executable);
  const [answered, setAnswered] = useState(false);
  const { busy, error, attempt } = useAttempt();
  const picker = useAttempt();
  const fields = useId();
  const next = { agent: id, executable: executable.trim() };
  const changed = next.executable !== saved.executable;

  const saveAndCheck = () => attempt(async () => {
    setAnswered(false);
    if (changed) await onSave(next);
    await invoke("assistant_check");
    setAnswered(true);
  });
  const choose = () => picker.attempt(async () => {
    const path = await open({ multiple: false, directory: false, title: `Choose the ${name} ACP executable or entry file` });
    if (typeof path === "string") { setExecutable(path); setAnswered(false); }
  });

  return (
    <form aria-label={`Options for ${name}`} onSubmit={(event) => { event.preventDefault(); void saveAndCheck(); }}>
      <p className="text-[12px] leading-[1.5] text-muted-foreground">
        {id === "antigravity"
          ? "Antigravity uses your own profile, including its settings, permissions, hooks and plugins. Choose its model and thinking level in the chat."
          : `${name} runs with a private home that holds only its sign-in, not your own settings for it. Choose its model in the chat.`}
      </p>
      <Label htmlFor={`${fields}-runtime`} className="mt-3 mb-1 block text-[12px]">ACP runtime</Label>
      <div className="flex gap-2">
        <Input id={`${fields}-runtime`} autoFocus autoComplete="off" spellCheck={false} disabled={busy} placeholder={(!saved.executable && agent.runtime) || "Detect automatically"} className="h-8 min-w-0 flex-1 bg-tile md:text-[13px]" value={executable} onChange={(event) => { setExecutable(event.target.value); setAnswered(false); }} />
        <Tip label="Choose a file"><Button type="button" variant="outline" size="icon-sm" aria-label="Choose the ACP runtime" disabled={busy} onClick={() => void choose()}><FolderOpen /></Button></Tip>
      </div>
      <p className="mt-1 text-[12px] leading-[1.5] text-muted-foreground">Leave empty to use the one Glade finds.</p>
      <PanelError>{error || picker.error}</PanelError>
      <div className={PANEL_ACTIONS}>
        <p role="status" className="mr-auto text-[12px] text-muted-foreground">{busy ? `Waiting for ${name} to answer…` : answered ? `${name} answered.` : ""}</p>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>{changed ? "Cancel" : "Close"}</Button>
        {/* After a failed check, the same runtime can be tried again. */}
        <ActionButton type="submit" variant="default" busy={busy} disabled={!changed && !error}>Save and check</ActionButton>
      </div>
    </form>
  );
}
