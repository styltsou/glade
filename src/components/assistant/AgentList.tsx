import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AppWindow, ExternalLink, KeyRound, LoaderCircle, RefreshCw, SquareTerminal } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tip } from "@/components/ui/tooltip";
import { Actions, AgainButton, Choice, ErrorLine, Item, PANEL_ACTIONS, Panel, Row, RowActions, useAttempt } from "@/components/SettingsParts";
import { AgentIcon } from "@/components/assistant/AgentIcon";
import { Fade, Swap } from "@/components/sync/Morph";
import { AGENT_NAMES, AGENTS_CHANGED, describeAgent, describeProgress, getAgents, lastAgents, rescanAgents, type AgentId, type AgentInfo, type AuthChoice } from "@/lib/assistantAgents";
import { clearInstallError, installAgent, useAgentInstalls } from "@/lib/agentInstalls";

type SignIn =
  | { step: "loading" }
  | { step: "choose"; methods: AuthChoice[] }
  | { step: "browser" }
  | { step: "terminal" }
  | { step: "note"; text: string };

const METHOD_ICONS = { browser: AppWindow, terminal: SquareTerminal, "api-key": KeyRound };
const ANTIGRAVITY_GUIDE = "https://antigravity.google/docs/cli/getting-started/";

// The registry is fetched once per app session, in the background.
let registryRefreshed = false;

/** Every agent Glade knows, with what each needs to be connected: install, sign in, or nothing. */
export function AgentList() {
  const [agents, setAgents] = useState(lastAgents);
  const [failure, setFailure] = useState("");
  const alive = useRef(true);

  const scan = useCallback(async (refresh: boolean) => {
    try {
      const found = await getAgents(refresh);
      if (!alive.current) return;
      setAgents(found);
      setFailure("");
    } catch (cause) { if (alive.current) setFailure(String(cause)); }
  }, []);

  // An install can finish long after the click, or in another window.
  useEffect(() => {
    const onChange = () => void scan(false);
    window.addEventListener(AGENTS_CHANGED, onChange);
    return () => window.removeEventListener(AGENTS_CHANGED, onChange);
  }, [scan]);

  useEffect(() => {
    alive.current = true;
    // Afresh each time, as an account may have been switched or signed out of outside Glade.
    const look = () => void rescanAgents().catch(() => { /* `scan` shows it */ });
    look();
    window.addEventListener("focus", look);
    if (!registryRefreshed) {
      registryRefreshed = true;
      void invoke("assistant_refresh_registry").then(() => scan(true)).catch(() => { /* offline: the bundled or cached registry stays */ });
    }
    return () => { alive.current = false; window.removeEventListener("focus", look); };
  }, [scan]);

  if (failure && !agents) return <Row label="Couldn't look for your agents" hint={<span role="alert" className="text-destructive">{failure}</span>} />;
  return (
    <>
    <div className="assistant-agent-list" aria-busy={!agents}>
      {agents
        ? agents.map((agent) => <AgentRow key={agent.id} agent={agent} />)
        : (Object.keys(AGENT_NAMES) as AgentId[]).map((id) => <AgentSkeleton key={id} agent={id} />)}
    </div>
    <ErrorLine className="pt-2">{failure && `Couldn't look for your agents: ${failure}`}</ErrorLine>
    </>
  );
}

/** Looks for agents that were installed or signed in outside Glade. A line icon in every icon style: it is a small tool beside a heading. */
export function LookAgain() {
  const { busy, attempt } = useAttempt();
  return <AgainButton variant="ghost" label="Look for agents again" busy={busy} onClick={() => void attempt(rescanAgents)}><RefreshCw /></AgainButton>;
}

/** A row before anything was ever found: as tall as the real one, with what is known already. A quick look ends before it shows. */
const AgentSkeleton = ({ agent }: { agent: AgentId }) => (
  <Item
    icon={<AgentTile agent={agent} />}
    name={AGENT_NAMES[agent]}
    detail={<Pending className="my-0.5 h-3 w-44" />}
    actions={<Pending className="h-8 w-16" />}
  />
);
const Pending = ({ className }: { className: string }) => (
  <div aria-hidden className="animate-in fade-in delay-200 fill-mode-backwards">
    <Skeleton className={`bg-foreground/10 motion-reduce:animate-none ${className}`} />
  </div>
);

const AgentTile = ({ agent }: { agent: AgentId }) =>
  <span className="assistant-agent-icon"><AgentIcon agent={agent} className="size-[18px]" /></span>;

function AgentRow({ agent }: { agent: AgentInfo }) {
  const { id } = agent;
  const installs = useAgentInstalls();
  const [step, setStep] = useState<SignIn>();
  const [signInError, setSignInError] = useState("");
  const { error, attempt } = useAttempt();

  const away = step?.step === "terminal" || step?.step === "browser";

  async function signIn(method?: AuthChoice): Promise<void> {
    setSignInError("");
    clearInstallError(id);
    try {
      if (!method) {
        setStep({ step: "loading" });
        const methods = await invoke<AuthChoice[]>("assistant_auth_methods", { agent: id });
        if (methods.length === 1 && methods[0].kind !== "api-key") return await signIn(methods[0]);
        return setStep(methods.length ? { step: "choose", methods } : { step: "note", text: "This agent offers no sign-in. Check its own setup." });
      }
      if (method.kind === "api-key") {
        return setStep({ step: "note", text: `${method.description ?? method.name}. Set the key in the environment Glade starts from, then look for agents again.` });
      }
      setStep({ step: method.kind });
      await invoke("assistant_sign_in", { agent: id, method: method.id });
      if (method.kind === "browser") await signedIn();
    } catch (cause) {
      setStep(undefined);
      setSignInError(String(cause));
    }
  }
  const signedIn = () => { setStep(undefined); return rescanAgents(); };
  const install = () => { setSignInError(""); void installAgent(id); };

  const { state, tone, detail, ready, action } = describeAgent(agent);
  const progress = installs.running[id];
  const installing = progress !== undefined;
  const line = installing ? describeProgress(progress)
    : step?.step === "browser" ? "Finish signing in in your browser"
    : step?.step === "terminal" ? "Finish signing in in the terminal window, then come back"
    : detail;
  // It has no install of Glade's, and can't tell whether it is signed in.
  const byHand = id !== "antigravity" ? null : !agent.runtime ? "install" : agent.auth === "unknown" ? "sign-in" : null;
  // Not beside a button that says the same, such as Install.
  const showState = !installing && !away && (ready || (!action && !byHand));
  const canUpdate = !!agent.update && !action;
  const doing = installing ? "installing" : step?.step === "terminal" ? "terminal" : step?.step === "loading" || step?.step === "browser" ? "signing-in" : [action, byHand, canUpdate].join();

  return (
    <Item
      icon={<AgentTile agent={id} />}
      name={agent.name}
      pill={<>
        {agent.runtime && agent.version && <span className="assistant-agent-version">{agent.version}</span>}
        <AnimatePresence initial={false}>
          {showState && <Fade key={state}><div role="status" className="assistant-agent-state" data-tone={tone}>{state}</div></Fade>}
        </AnimatePresence>
      </>}
      // Counting up a download is not a change worth a fade.
      detail={line && <Swap id={installing ? "installing" : line} className="block tabular-nums" inner="block truncate">{line}</Swap>}
      actions={<Actions><Fade key={doing}>{
        installing ? (
          <div className="flex items-center gap-2">
            <LoaderCircle aria-hidden className="size-3.5 text-muted-foreground motion-safe:animate-spin" />
            <Button variant="ghost" size="sm" onClick={() => void invoke("assistant_cancel_install", { agent: id })}>Cancel</Button>
          </div>
        ) : step?.step === "terminal" ? (
          <Button variant="secondary" size="sm" onClick={() => void signedIn()}>Done</Button>
        ) : step?.step === "loading" || step?.step === "browser" ? (
          <LoaderCircle role="img" aria-label="Signing in" className="size-3.5 text-muted-foreground motion-safe:animate-spin" />
        ) : (
          <RowActions away={step?.step === "choose" || step?.step === "note"}>
            {/* One button at most: filled for what the agent needs next, outlined when it may not need it. */}
            {/* A page on the web, so a link and not a button. */}
            {byHand === "install" && <Button variant="link" size="sm" role="link" className="px-0 has-[>svg]:px-0" onClick={() => void attempt(() => openUrl(ANTIGRAVITY_GUIDE))}>Install instructions<ExternalLink aria-hidden className="size-3.5" /></Button>}
            {byHand === "sign-in" && <Button variant="outline" size="sm" onClick={() => void signIn({ id: "glade-terminal-login", name: "Sign in", description: null, kind: "terminal" })}>Sign in</Button>}
            {action === "install" && <Button variant="secondary" size="sm" onClick={install}>Install</Button>}
            {action === "sign-in" && <Button variant="secondary" size="sm" onClick={() => void signIn()}>Sign in</Button>}
            {canUpdate && <Tip label={`Update to ${agent.update}`}><Button variant="secondary" size="sm" onClick={install}>Update</Button></Tip>}
          </RowActions>
        )
      }</Fade></Actions>}
    >
      {/* Laid over the room under the text, so nothing moves when a download starts. */}
      <div className="relative">
        <AnimatePresence initial={false}>
          {progress?.stage === "downloading" && progress.total && (
            <Fade key="progress" className="absolute right-3.5 bottom-1 left-15">
              <div className="assistant-agent-progress" aria-hidden><span style={{ width: `${Math.min(100, (progress.received / progress.total) * 100)}%` }} /></div>
            </Fade>
          )}
        </AnimatePresence>
      </div>
      <ErrorLine>{installing ? "" : signInError || error || installs.errors[id] || ""}</ErrorLine>
      <AnimatePresence initial={false}>
        {step?.step === "choose" && (
          <Panel key="choose" role="group" aria-label={`Sign in to ${agent.name}`}>
            <p className="text-[12px] leading-[1.5]">How do you want to sign in?</p>
            <div className="-mx-2 mt-1.5">
              {step.methods.map((method) => {
                const Icon = METHOD_ICONS[method.kind];
                return <Choice key={method.id} icon={<Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />} hint={method.description} onClick={() => void signIn(method)}>{method.name}</Choice>;
              })}
            </div>
            <div className={`${PANEL_ACTIONS} mt-2`}><Button variant="ghost" size="sm" onClick={() => setStep(undefined)}>Cancel</Button></div>
          </Panel>
        )}
        {step?.step === "note" && (
          <Panel key="note">
            <p className="text-[12px] leading-[1.5]">{step.text}</p>
            <div className={PANEL_ACTIONS}><Button variant="secondary" size="sm" onClick={() => setStep(undefined)}>OK</Button></div>
          </Panel>
        )}
      </AnimatePresence>
    </Item>
  );
}
