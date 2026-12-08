import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronDown, Settings2 } from "lucide-react";
import type { AgentOption } from "@/lib/assistant";
import { AGENT_NAMES, type AgentId, type AgentInfo } from "@/lib/assistantAgents";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { openAISettings } from "@/components/SettingsDialog";
import codexIcon from "@/assets/agents/codex.svg";
import claudeIcon from "@/assets/agents/claude.svg";
import opencodeIcon from "@/assets/agents/opencode.svg";
import antigravityIcon from "@/assets/agents/gemini.svg";

const icons: Record<AgentId, string> = { codex: codexIcon, claude: claudeIcon, opencode: opencodeIcon, antigravity: antigravityIcon };

export function ModelPicker({ agents, agent, options, disabled, running = false, onSelect, onEffort }: {
  agents: AgentInfo[] | null; agent?: AgentId; options: AgentOption[]; disabled: boolean;
  running?: boolean;
  onSelect(agent: AgentId, option?: { id: string; value: string }): void;
  onEffort?(id: string, value: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [catalogs, setCatalogs] = useState<Partial<Record<AgentId, AgentOption[]>>>({});
  const [errors, setErrors] = useState<Partial<Record<AgentId, string>>>({});
  const loading = useRef(new Set<AgentId>());
  const discovering = useRef(false);
  const typed = useRef({ text: "", at: 0 });
  const current = options.find((option) => option.category === "model");
  const label = current?.options.flatMap((value) => "options" in value ? value.options : [value]).find((value) => value.value === current.currentValue)?.name;
  const effort = options.find((option) => option.category === "thought_level");
  const efforts = effort?.options.flatMap((value) => "options" in value ? value.options : [value]);
  const effortLabel = efforts?.find((value) => value.value === effort?.currentValue)?.name;
  async function discover() {
    if (discovering.current) return;
    discovering.current = true;
    // One process at a time keeps model discovery light on memory. No prompt is sent.
    try { for (const ready of agents ?? []) {
      if (ready.id === agent || catalogs[ready.id] || loading.current.has(ready.id)) continue;
      loading.current.add(ready.id);
      try {
        const found = await invoke<AgentOption[]>("assistant_agent_options", { provider: ready.id });
        setCatalogs((all) => ({ ...all, [ready.id]: found }));
        setErrors((all) => ({ ...all, [ready.id]: undefined }));
      } catch { setErrors((all) => ({ ...all, [ready.id]: "Couldn’t load models. Reopen to retry." })); }
      finally { loading.current.delete(ready.id); }
    } } finally { discovering.current = false; }
  }
  const available = agents?.length ? agents.map((ready) => ready.id) : agent ? [agent] : [];
  const row = "flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent";
  return <Popover open={open} onOpenChange={(next) => { setOpen(next); typed.current = { text: "", at: 0 }; if (next) void discover(); }}>
    <PopoverTrigger asChild><button type="button" className="assistant-agent-button min-w-0 max-w-64" aria-label="Select model and effort">{agent && <img aria-hidden="true" alt="" src={icons[agent]} className="size-3.5 shrink-0 opacity-80 dark:invert" />}<span className="truncate font-medium text-foreground">{label ?? (agent ? AGENT_NAMES[agent] : "Model")}</span>{effortLabel && <span className="shrink-0 font-medium text-foreground/75">{effortLabel}</span>}<ChevronDown className="size-3.5 shrink-0 opacity-60" /></button></PopoverTrigger>
    <PopoverContent side="top" align="end" collisionPadding={8} className="w-72 max-w-[calc(100vw-2rem)] overflow-hidden bg-background p-1.5" aria-label="Model and effort" data-assistant onKeyDown={(event) => {
        event.stopPropagation();
        if ((event.target as HTMLElement).closest('[data-slot="select-trigger"], [data-slot="select-content"]') || event.nativeEvent.isComposing) return;
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)')];
        if (!items.length) return;
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const previous = event.timeStamp - typed.current.at > 800 ? "" : typed.current.text;
          if (event.key === " " && !previous) return;
          event.preventDefault();
          typed.current = { text: previous + event.key.toLowerCase(), at: event.timeStamp };
          const query = typed.current.text.trim();
          const label = (item: HTMLElement) => item.textContent?.toLowerCase() ?? "";
          const match = items.find((item) => label(item) === query || item.dataset.value?.toLowerCase() === query)
            ?? items.find((item) => label(item).startsWith(query))
            ?? items.find((item) => label(item).includes(query) || item.dataset.value?.toLowerCase().includes(query));
          match?.focus(); match?.scrollIntoView?.({ block: "nearest" });
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        typed.current = { text: "", at: 0 };
        const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (currentIndex + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
        event.preventDefault(); items[next].focus();
      }}>
      {running && <p className="px-2.5 py-2 text-xs text-muted-foreground">You can browse models while the agent works. Change model or effort after this response finishes.</p>}
      <div role="listbox" aria-label="Model" aria-disabled={disabled || running} className="max-h-64 overflow-y-auto">
      {available.map((id) => {
        const offered = id === agent ? options : catalogs[id];
        const model = offered?.find((option) => option.category === "model");
        const values = model?.options.flatMap((value) => "options" in value ? value.options : [value]);
        return <div key={id} role="group" aria-label={AGENT_NAMES[id]}>
          <div className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{AGENT_NAMES[id]}</div>
          {values?.length && model ? values.map((value) => <button type="button" disabled={disabled || running} role="option" data-value={value.value} aria-selected={id === agent && value.value === model.currentValue} key={value.value} className={row} onClick={() => { onSelect(id, { id: model.id, value: value.value }); setOpen(false); }}>
            <span className="min-w-0 flex-1 whitespace-normal break-words">{value.name}</span><Check className={`size-3.5 shrink-0 ${id === agent && value.value === model.currentValue ? "" : "invisible"}`} />
          </button>) : offered ? <button type="button" disabled={disabled || running} role="option" aria-selected={id === agent} className={row} onClick={() => { onSelect(id); setOpen(false); }}>Default model</button> : <p className="px-2.5 py-2 text-xs text-muted-foreground">{errors[id] ?? "Loading models…"}</p>}
        </div>;
      })}
      {!available.length && <p className="px-2.5 py-2 text-xs text-muted-foreground">No agent is ready yet.</p>}
      </div>
      {effort && efforts && <div className="mt-1 flex items-center justify-between gap-3 px-2.5 py-2 text-sm">
        <span>Effort</span>
        <Select value={effort.currentValue} disabled={disabled || running} onValueChange={(value) => onEffort?.(effort.id, value)}>
          <SelectTrigger aria-label="Thinking effort" size="sm" className="max-w-36 text-xs transition-none"><SelectValue /></SelectTrigger>
          <SelectContent position="popper" side="top" align="end" sideOffset={4} collisionPadding={8} className="bg-background" data-assistant>{efforts.map((value) => <SelectItem key={value.value} value={value.value}>{value.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>}
      <button type="button" className={`${row} mt-1 text-muted-foreground`} onClick={() => { setOpen(false); openAISettings(); }}><Settings2 className="size-4" />Configure agents…</button>
    </PopoverContent>
  </Popover>;
}
