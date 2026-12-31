import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { LoaderCircle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { AGENTS_CHANGED, describeAgent, describeProgress, getAgents, type AgentId, type AgentInfo, type AuthChoice } from "@/lib/assistantAgents";
import { clearInstallError, installAgent, useAgentInstalls } from "@/lib/agentInstalls";
import { cn } from "@/lib/utils";

type SignIn =
  | { step: "loading" }
  | { step: "choose"; methods: AuthChoice[] }
  | { step: "browser" }
  | { step: "terminal" }
  | { step: "note"; text: string };

// The registry is fetched once per app session, in the background.
let registryRefreshed = false;

/** Every agent Glade knows, with what each needs next: install, sign in, or nothing. */
export function AgentList({ selected, onSelect, onRefresh }: { selected: AgentId | null; onSelect?: (id: AgentId) => void; onRefresh?: (agents: AgentInfo[]) => void }) {
  const [agents, setAgents] = useState<AgentInfo[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const installs = useAgentInstalls();
  const [signIns, setSignIns] = useState<Partial<Record<AgentId, SignIn>>>({});
  const [errors, setErrors] = useState<Partial<Record<AgentId, string>>>({});
  const alive = useRef(true);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const scan = useCallback(async (refresh: boolean) => {
    setScanning(true);
    try {
      const found = await getAgents(refresh);
      if (!alive.current) return;
      setAgents(found);
      onRefreshRef.current?.(found);
    } catch (cause) { console.error(cause); }
    finally { if (alive.current) setScanning(false); }
  }, []);

  useEffect(() => {
    alive.current = true;
    void scan(false);
    if (!registryRefreshed) {
      registryRefreshed = true;
      void invoke("assistant_refresh_registry").then(() => scan(true)).catch(() => { /* offline: the bundled or cached registry stays */ });
    }
    return () => { alive.current = false; };
  }, [scan]);

  // An install can finish long after the click, or in another window.
  useEffect(() => {
    const onChange = () => void scan(false);
    window.addEventListener(AGENTS_CHANGED, onChange);
    return () => window.removeEventListener(AGENTS_CHANGED, onChange);
  }, [scan]);

  // Coming back from a browser or terminal sign-in shows its result.
  useEffect(() => {
    const pending = Object.values(signIns).some((s) => s?.step === "terminal" || s?.step === "browser");
    if (!pending) return;
    const onFocus = () => void scan(true);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [signIns, scan]);

  const setFor = <T,>(set: React.Dispatch<React.SetStateAction<Partial<Record<AgentId, T>>>>, id: AgentId, value: NoInfer<T> | undefined) =>
    set((current) => { const next = { ...current }; if (value === undefined) delete next[id]; else next[id] = value; return next; });

  function install(id: AgentId) {
    setFor(setErrors, id, undefined);
    void installAgent(id);
  }

  async function signIn(id: AgentId, method?: AuthChoice) {
    setFor(setErrors, id, undefined);
    clearInstallError(id);
    try {
      if (!method) {
        setFor(setSignIns, id, { step: "loading" });
        const methods = await invoke<AuthChoice[]>("assistant_auth_methods", { agent: id });
        const usable = methods.filter((m) => m.kind !== "api-key");
        if (usable.length === 1 && methods.length === 1) return void signIn(id, usable[0]);
        if (!methods.length) { setFor(setSignIns, id, { step: "note", text: "This agent offers no sign-in. Check its own setup." }); return; }
        setFor(setSignIns, id, { step: "choose", methods });
        return;
      }
      if (method.kind === "api-key") {
        setFor(setSignIns, id, { step: "note", text: `${method.description ?? method.name}. Set the key in the environment Glade starts from, then look for agents again.` });
        return;
      }
      setFor(setSignIns, id, { step: method.kind === "browser" ? "browser" : "terminal" });
      await invoke("assistant_sign_in", { agent: id, method: method.id });
      if (method.kind === "browser") {
        setFor(setSignIns, id, undefined);
        window.dispatchEvent(new Event(AGENTS_CHANGED));
        await scan(true);
      }
    } catch (cause) {
      setFor(setSignIns, id, undefined);
      setFor(setErrors, id, String(cause));
    }
  }

  async function finishedInTerminal(id: AgentId) {
    setFor(setSignIns, id, undefined);
    window.dispatchEvent(new Event(AGENTS_CHANGED));
    await scan(true);
  }

  return (
    <div>
      <div className="assistant-agent-list" role="radiogroup" aria-label="Agent" aria-busy={!agents}>
        {agents ? agents.map((agent) => {
          const isSelected = agent.id === selected;
          const { state, tone, detail, ready, action } = describeAgent(agent, isSelected);
          const progress = installs.running[agent.id];
          const installing = progress !== undefined;
          const step = signIns[agent.id];
          const error = errors[agent.id] ?? installs.errors[agent.id];
          const selectable = ready && !!onSelect && !installing;
          const line = installing ? describeProgress(progress)
            : step?.step === "browser" ? "Finish signing in in your browser"
            : step?.step === "terminal" ? "Finish signing in in the terminal window, then come back."
            : detail;
          // Not beside a button that says the same, such as Install.
          const byHand = agent.id === "antigravity" && (!agent.runtime || agent.auth === "unknown");
          const showState = !installing && !step && ((isSelected && ready) || (!action && !byHand));
          const choose = () => { if (selectable && !isSelected) onSelect!(agent.id); };
          return (
            <div key={agent.id} className="assistant-agent-item">
              <div
                className="assistant-agent-row"
                data-installed={agent.installed || action === "install"}
                data-selectable={selectable || undefined}
                role={onSelect ? "radio" : undefined}
                aria-checked={onSelect ? isSelected : undefined}
                aria-disabled={onSelect && !selectable ? true : undefined}
                tabIndex={selectable ? 0 : undefined}
                onClick={choose}
                onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); choose(); } }}
              >
                <div className="min-w-0 flex-1">
                  <div className="assistant-agent-name">{agent.name}{agent.runtime && agent.version && <span className="assistant-agent-version">{agent.version}</span>}{showState && <span className="assistant-agent-state" data-tone={tone}>{state}</span>}</div>
                  {line && <div className="assistant-agent-detail">{line}</div>}
                  {installing && progress?.stage === "downloading" && progress.total ? (
                    <div className="assistant-agent-progress" aria-hidden><span style={{ width: `${Math.min(100, (progress.received / progress.total) * 100)}%` }} /></div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2" onClick={(event) => event.stopPropagation()}>
                  {installing ? (
                    <>
                      <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" aria-hidden />
                      <Button variant="ghost" size="sm" onClick={() => void invoke("assistant_cancel_install", { agent: agent.id })}>Cancel</Button>
                    </>
                  ) : step?.step === "terminal" ? (
                    <Button variant="outline" size="sm" onClick={() => void finishedInTerminal(agent.id)}>Done</Button>
                  ) : step?.step === "loading" || step?.step === "browser" ? (
                    <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" aria-label="Signing in" />
                  ) : agent.id === "antigravity" && !agent.runtime ? (
                    <Button variant="outline" size="sm" onClick={() => void openUrl("https://antigravity.google/docs/cli/getting-started/").catch((cause) => setFor(setErrors, agent.id, String(cause)))}>Install instructions</Button>
                  ) : agent.id === "antigravity" && agent.auth === "unknown" ? (
                    <Button variant="outline" size="sm" onClick={() => void signIn(agent.id, { id: "glade-terminal-login", name: "Sign in", description: null, kind: "terminal" })}>Sign in</Button>
                  ) : action === "install" ? (
                    <Button variant="outline" size="sm" onClick={() => install(agent.id)}>Install</Button>
                  ) : action === "sign-in" ? (
                    <Button variant="outline" size="sm" onClick={() => void signIn(agent.id)}>Sign in</Button>
                  ) : agent.update ? (
                    <Tip label={`Update to v${agent.update}`}><Button variant="ghost" size="sm" onClick={() => install(agent.id)}>Update</Button></Tip>
                  ) : null}
                </div>
              </div>
              {step?.step === "choose" && (
                <div className="assistant-agent-methods">
                  <span className="assistant-agent-detail">Sign in with</span>
                  {step.methods.map((method) => (
                    <Tip key={method.id} label={method.description}><Button variant="outline" size="sm" onClick={() => void signIn(agent.id, method)}>{method.name}</Button></Tip>
                  ))}
                  <Button variant="ghost" size="sm" onClick={() => setFor(setSignIns, agent.id, undefined)}>Cancel</Button>
                </div>
              )}
              {step?.step === "note" && (
                <div className="assistant-agent-methods">
                  <span className="assistant-agent-detail whitespace-normal">{step.text}</span>
                  <Button variant="ghost" size="sm" onClick={() => setFor(setSignIns, agent.id, undefined)}>OK</Button>
                </div>
              )}
              {error && <p role="alert" className="assistant-agent-error">{error}</p>}
            </div>
          );
        }) : <div className="assistant-agent-row"><span className="assistant-agent-detail">Looking for agents…</span></div>}
      </div>
      <div className="mt-1.5 flex justify-end">
        <button type="button" className={cn("inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground", scanning && "pointer-events-none")} onClick={() => void scan(true)}>
          <RotateCw className={cn("size-3", scanning && "animate-spin")} />Look again
        </button>
      </div>
    </div>
  );
}
