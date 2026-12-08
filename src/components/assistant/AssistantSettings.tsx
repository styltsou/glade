import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronRight, FolderOpen, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Row, Section } from "@/components/SettingsParts";
import type { AssistantStatus } from "@/lib/assistant";
import { AGENT_NAMES, AGENTS_CHANGED, MODEL_HINTS, describeAgent, type AgentInfo, type AssistantConfig } from "@/lib/assistantAgents";
import { AgentList } from "@/components/assistant/AgentList";
import { confirmDialog } from "@/components/ConfirmDialog";
import { useAssistant } from "@/store/assistant";
import type { ApprovalKind } from "@/lib/assistantEdits";

type Check = { state: "idle" } | { state: "checking" } | { state: "ok" } | { state: "failed"; message: string };

const EMPTY: AssistantConfig = { agent: "codex", executable: "", model: "" };

const ALLOWED_LABELS: Record<ApprovalKind, string> = {
  rename: "Renaming files and folders",
  move: "Moving files and folders",
  delete: "Deleting files and folders",
};

export function AssistantSettings() {
  const alwaysAllowed = useAssistant((s) => s.alwaysAllowed);
  const [config, setConfig] = useState<AssistantConfig>(EMPTY);
  const [saved, setSaved] = useState<AssistantConfig>(EMPTY);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [check, setCheck] = useState<Check>({ state: "idle" });
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    try { setStatus(await invoke<AssistantStatus>("assistant_status")); }
    catch (cause) { setError(String(cause)); }
  }, []);

  useEffect(() => {
    let active = true;
    void invoke<AssistantConfig>("assistant_get_config").then((value) => { if (active) { setConfig(value); setSaved(value); } }).catch((cause) => { if (active) setError(String(cause)); });
    void loadStatus();
    window.addEventListener(AGENTS_CHANGED, loadStatus);
    return () => { active = false; window.removeEventListener(AGENTS_CHANGED, loadStatus); };
  }, [loadStatus]);

  async function persist(next: AssistantConfig) {
    if (next.agent === saved.agent && next.executable === saved.executable && next.model === saved.model) return;
    setError("");
    try {
      await invoke("assistant_save_config", { config: next });
      setConfig(next);
      setSaved(next);
      setCheck({ state: "idle" });
      window.dispatchEvent(new Event(AGENTS_CHANGED));
    } catch (cause) {
      setError(String(cause));
      setConfig(saved);
    }
  }

  const [cleared, setCleared] = useState(false);
  async function clearChats() {
    const yes = await confirmDialog({
      title: "Delete all chats?",
      message: "Every saved assistant chat, in every folder, is deleted from this device. This cannot be undone. Your notes are not affected.",
      confirmLabel: "Delete all chats",
    });
    if (!yes) return;
    try { await useAssistant.getState().clearChats(); setCleared(true); }
    catch (cause) { setError(String(cause)); }
  }

  async function checkConnection() {
    setCheck({ state: "checking" });
    try { await invoke("assistant_check"); setCheck({ state: "ok" }); }
    catch (cause) { setCheck({ state: "failed", message: String(cause) }); }
  }

  async function chooseRuntime() {
    try {
      const path = await open({ multiple: false, directory: false, title: `Choose the ${AGENT_NAMES[config.agent]} ACP executable or entry file` });
      if (typeof path === "string") await persist({ ...config, executable: path });
    } catch (cause) { setError(String(cause)); }
  }

  const current = agents?.find((a) => a.id === config.agent);
  const currentReady = !!current && describeAgent(current).ready;
  const name = AGENT_NAMES[config.agent];
  // With the agent ready, any remaining reason it is unavailable is shown here.
  const platformNotice = currentReady && status && !status.available ? status.reason : null;
  const blurOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === "Enter") event.currentTarget.blur(); };

  return <div aria-label="AI settings">
    {platformNotice && <p className="mt-4 rounded-lg bg-muted px-3 py-2.5 text-[12px] leading-relaxed text-muted-foreground">{platformNotice}</p>}

    <Section heading="Agent">
      <AgentList selected={saved.agent} onSelect={(id) => void persist({ agent: id, executable: "", model: "" })} onRefresh={setAgents} />
    </Section>

    <Section heading={name}>
      {config.agent !== "antigravity" && <Row label="Model" hint={MODEL_HINTS[config.agent]}>
        <Input aria-label={`${name} model`} value={config.model} placeholder="Default" className="h-8 w-44 text-[13px]"
          onChange={(event) => setConfig({ ...config, model: event.target.value })}
          onBlur={() => void persist(config)} onKeyDown={blurOnEnter} />
      </Row>}
      {config.agent === "antigravity" && <Row label="Model" hint="Choose the model and thinking level in the chat picker." />}
      {config.agent === "antigravity" && <Row label="Antigravity settings" hint="Antigravity uses your own profile, including its settings, permissions, hooks and plugins." />}
      <Row label="Connection" hint={check.state === "ok" ? `Connected to ${name}.` : check.state === "failed" ? <span className="text-destructive">{check.message}</span> : `Starts ${name} once to confirm it answers.`}>
        <Button variant="outline" size="sm" disabled={!currentReady || check.state === "checking"} onClick={() => void checkConnection()}>
          {check.state === "checking" && <LoaderCircle className="size-3.5 animate-spin" />}Check
        </Button>
      </Row>
    </Section>

    <Section heading="Changes to files and folders">
      <Row label="Agent permissions" hint="The agent's selected mode controls when it asks. Some modes allow commands, moves and deletions inside your notes folder without asking. Glade shows permission requests the agent sends." />
    </Section>

    {alwaysAllowed.length > 0 && <Section heading="Permissions for older chats">
      {alwaysAllowed.map((kind) => (
        <Row key={kind} label={ALLOWED_LABELS[kind]} hint="Allowed in every chat without asking.">
          <Button variant="outline" size="sm" onClick={() => useAssistant.getState().revokeAlwaysAllowed(kind)}>Ask again</Button>
        </Row>
      ))}
    </Section>}

    <Section heading="Chat history">
      <Row label="Saved chats" hint={cleared ? "All chats were deleted." : "Kept on this device, per folder. Open them from the history button in the assistant."}>
        <Button variant="outline" size="sm" onClick={() => void clearChats()}>Clear all…</Button>
      </Row>
    </Section>

    <Collapsible className="pt-3">
      <CollapsibleTrigger className="group flex items-center gap-1 py-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronRight className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-90" />Advanced
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-2 pb-1">
          <label htmlFor="ai-executable" className="text-[14px]">ACP runtime</label>
          <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">Glade finds {name}'s on its own. Choose a file only to override it.</p>
          <div className="mt-2 flex gap-2">
            <Input id="ai-executable" value={config.executable} placeholder={current?.runtime ?? "Detect automatically"} className="h-8 min-w-0 flex-1 text-[12px]"
              onChange={(event) => setConfig({ ...config, executable: event.target.value })}
              onBlur={() => void persist(config)} onKeyDown={blurOnEnter} />
            <Button variant="outline" size="icon-sm" aria-label="Choose ACP runtime" onClick={() => void chooseRuntime()}><FolderOpen className="size-3.5" /></Button>
          </div>
          {saved.executable && <button type="button" className="mt-2 text-[12px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => void persist({ ...config, executable: "" })}>Use the detected runtime</button>}
        </div>
      </CollapsibleContent>
    </Collapsible>

    {error && <p role="alert" className="mt-3 text-[12px] text-destructive whitespace-pre-wrap">{error}</p>}
    <p className="mt-5 text-[12px] leading-relaxed text-muted-foreground">The agent works in your open notes folder with its own tools and permissions. What it reads is sent through the agent's own model service and account. It runs with a private home that holds only its sign-in, not your agent settings. Chats are saved on this device only.</p>
  </div>;
}
