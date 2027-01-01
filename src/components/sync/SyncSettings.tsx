import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronRight, FolderPlus, LoaderCircle, RefreshCw } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tip } from "@/components/ui/tooltip";
import { confirmDialog } from "@/components/ConfirmDialog";
import { ActionIcon } from "@/components/ActionIcon";
import { KindIcon } from "@/components/KindIcon";
import { Row, Section } from "@/components/SettingsParts";
import { EASE_SOFT, Fade, Reveal, Swap } from "@/components/sync/Morph";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncPill } from "@/components/sync/SyncPill";
import { SyncProgress } from "@/components/sync/SyncProgress";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { baseName, shortenPath } from "@/lib/paths";
import { useMinuteClock } from "@/lib/relativeTime";
import { countFiles, lastSynced, mergeLines, mergesFolders, reviewText, syncByHand, syncNote, syncProgress } from "@/lib/syncStatus";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import type { SyncFolder, SyncPreview, SyncProvider, SyncProviderId, SyncRemoteFolder } from "@/types";

/** What a service leaves out, where it is less than all of what is in the folder there. */
const LIMITS: Partial<Record<SyncProviderId, string>> = {
  google_drive: "Files added there by hand aren't picked up.",
};

/** The keys each service gives to an app, as it calls them. */
const KEYS: Record<SyncProviderId, { id: string; secret?: string }> = {
  google_drive: { id: "Client ID", secret: "Client secret" },
  dropbox: { id: "App key" },
};
const KEYS_GUIDE = "https://github.com/styltsou/glade/blob/main/docs/folder-sync-setup.md";

/** Something that takes a moment and may fail, with the failure to show beside it. */
function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, attempt };
}

/**
 * Something to fill in or decide, under the item it belongs to. What it is for is the primary action, at the right.
 * It grows out of the row and shrinks back into it, inside an `AnimatePresence`.
 */
function Panel({ className, children, ...props }: { className?: string; children: React.ReactNode; role?: string; "aria-label"?: string }) {
  const present = useIsPresent();
  const reduceMotion = useReducedMotion();
  const away = reduceMotion ? { opacity: 0 } : { height: 0, marginTop: 0, marginBottom: 0, opacity: 0 };
  return (
    <motion.div
      {...props}
      // On its way out it can't be answered any more.
      {...(!present && { inert: "" })}
      initial={away}
      animate={{ height: "auto", marginTop: 4, marginBottom: 12, opacity: 1, transition: { duration: 0.2, ease: EASE_SOFT } }}
      exit={{ ...away, transition: { duration: 0.14, ease: EASE_SOFT } }}
      // Runs the fade in step with the height. Left to WebKit, one without the other flashes as it ends.
      onUpdate={() => {}}
      // Clipped rather than hidden, or the field that takes the focus scrolls the box while it is still small.
      className={cn("mx-3.5 overflow-clip rounded-lg bg-foreground/[0.04]", className)}
    >
      <div className="p-4">{children}</div>
    </motion.div>
  );
}
const PANEL_ACTIONS = "mt-4 flex items-center justify-end gap-2";

/** The buttons of a row, away while its panel is open. They keep their room, so the row stays as it is. */
const RowActions = ({ away, children }: { away: boolean; children: React.ReactNode }) =>
  <div className={cn("flex gap-2 duration-100", away ? "invisible opacity-0 transition-[opacity,visibility]" : "transition-opacity")}>{children}</div>;

const ErrorLine = ({ className = UNDER_ITEM, children }: { className?: string; children: string }) => (
  <AnimatePresence initial={false}>
    {children && <Reveal><p role="alert" className={cn(className, "text-[12px] leading-[1.5] break-words text-destructive")}>{children}</p></Reveal>}
  </AnimatePresence>
);

/** The buttons of a row as they come and go with its state: what is at the right end stays where it is. */
const Actions = ({ children }: { children: React.ReactNode }) => (
  <div className="relative flex shrink-0 items-center">
    <AnimatePresence initial={false} mode="popLayout" anchorX="right">{children}</AnimatePresence>
  </div>
);

/** Keeps its width while it works: the spinner stands where the label was. */
function ActionButton({ busy, disabled, children, ...props }: React.ComponentProps<typeof Button> & { busy?: boolean }) {
  return (
    <Button variant="outline" size="sm" disabled={busy || disabled} aria-busy={busy || undefined} {...props}>
      {busy && <LoaderCircle aria-hidden className="absolute size-3.5 motion-safe:animate-spin" />}
      <span className={cn(busy && "opacity-0")}>{children}</span>
    </Button>
  );
}

/** Does over what failed. */
const AgainButton = ({ label, busy, disabled, onClick }: { label: string; busy?: boolean; disabled?: boolean; onClick: () => void }) => (
  <Tip label={label}>
    <Button variant="outline" size="icon-sm" aria-label={label} aria-busy={busy || undefined} disabled={busy || disabled} onClick={onClick}>
      {busy ? <LoaderCircle aria-hidden className="motion-safe:animate-spin" /> : <ActionIcon action="sync-now" line={RefreshCw} />}
    </Button>
  </Tip>
);

/** Files behind a line that says how many, each with a word about it if there is one. */
function FileList({ label, files }: { label: string; files: { path: string; note?: string }[] }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm py-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronRight aria-hidden className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-90" />{label}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1 max-h-48 overflow-y-auto pl-[18px] text-[12px] leading-[1.5]">
          {files.map(({ path, note }) => (
            <li key={`${path} ${note}`} className="py-1 break-words">{path}{note && <div className="text-muted-foreground">{note}</div>}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One account or folder there, as the agents look in Settings → AI: a mark, a name with its state in a pill, a quiet line, its actions. */
function Item({ icon, name, pill, detail, actions, children }: {
  icon: React.ReactNode; name: string; pill?: React.ReactNode; detail?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="assistant-agent-item">
      <div className="assistant-agent-row">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="assistant-agent-name"><span className="truncate">{name}</span>{pill}</div>
          {detail && <div className="assistant-agent-detail">{detail}</div>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}
/** A service's mark on a tile, as an agent's is. */
const ServiceIcon = ({ provider }: { provider: SyncProviderId }) =>
  <span className="assistant-agent-icon"><ProviderIcon provider={provider} className="size-[18px]" /></span>;
/** Large enough to stand without one, in the same width. */
const FOLDER_ICON = <span className="flex w-[34px] shrink-0 justify-center"><KindIcon kind="folder" className="size-7 text-muted-foreground" /></span>;
/** Below an item's row, in line with its text. */
const UNDER_ITEM = "pr-3.5 pb-3 pl-15";

/** Named only up to a point. */
const listLabel = (what: string, listed: number, all: number) => (listed < all ? `${what} (the first ${listed})` : what);

/** Sign in to a service. Glade uses one at a time, so with another connected it says first what that means. */
async function connect({ id, name }: SyncProvider) {
  const { sync, connectSync } = useStore.getState();
  const current = sync?.providers.find((p) => p.account && p.id !== id)?.name;
  const yes = !current || await confirmDialog({
    title: `Switch to ${name}?`,
    message: `Glade syncs with one service at a time. Once you're signed in, ${current} is disconnected and your synced folders move to ${name}, each when you open it. No files are deleted.`,
    confirmLabel: `Switch to ${name}`,
  });
  if (yes) await connectSync(id);
}

/** Settings → Sync: the service Glade is signed in to, the open folder, and the folders kept there. */
export function SyncSettings() {
  const providers = useStore((s) => s.sync?.providers);
  const root = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const synced = useSyncFolder();
  const connected = providers?.find((p) => p.account && p.configured);
  const kept = useKeptFolders(connected, synced?.remote_id);
  if (!providers) return null;
  // Only once the user has decided on the merge that setting it up needs.
  const settled = synced?.state === "needs_review" && !synced.deletions ? null : synced;

  return (
    <div aria-label="Sync settings">
      <Section heading="Accounts" description="Keep a folder the same on all your computers. Glade uses one service at a time.">
        <div className="assistant-agent-list">
          {providers.map((provider) => <AccountRow key={provider.id} provider={provider} switches={providers.some((p) => p.account && p.id !== provider.id)} />)}
        </div>
      </Section>
      <AnimatePresence initial={false}>
        {root && (settled || connected) && (
          <Reveal key={root}>
            <div className="pt-8"><CurrentFolder root={root} folder={settled} provider={connected} own={providers.find((p) => p.id === settled?.provider)} folders={kept.folders} /></div>
          </Reveal>
        )}
        {/* A folder that doesn't sync yet first chooses among the same ones, once it is turned on. */}
        {connected && (!root || settled) && (
          <Reveal key={`${connected.id} ${connected.account!.id}`}><KeptFolders provider={connected} own={settled?.remote_id} kept={kept} /></Reveal>
        )}
      </AnimatePresence>
    </div>
  );
}

/** `switches`: another service is connected, which this one would replace. */
function AccountRow({ provider, switches }: { provider: SyncProvider; switches: boolean }) {
  const { id, name, account, connecting, configured, own_key } = provider;
  const { busy, error, attempt } = useAttempt();
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement | null>(null);
  // The one that fades out goes last, and is not to take this along.
  const setEdit = (button: HTMLButtonElement | null) => { if (button) edit.current = button; };
  const done = () => {
    setEditing(false);
    // Back to the button that opened the form, once it is there again.
    requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }));
  };
  const signInError = useStore((s) => (s.syncSignInError?.provider === id ? s.syncSignInError.message : ""));

  const disconnect = async () => {
    const yes = await confirmDialog({
      title: `Disconnect ${name}?`,
      message: `Your folders stop syncing until you connect a service again. Their files stay on this computer and in ${name}.`,
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (yes) await attempt(() => useStore.getState().disconnectSync(id));
  };

  const detail = connecting ? "Finish signing in in your browser"
    : !configured ? `Needs keys from ${name}, free to get`
    : account ? account.email || account.name
    : "Not connected";
  return (
    <Item
      icon={<ServiceIcon provider={id} />}
      name={name}
      pill={
        <AnimatePresence initial={false}>
          {account && configured && !connecting && <Fade><div role="status" className="assistant-agent-state" data-tone="ready">Connected</div></Fade>}
        </AnimatePresence>
      }
      detail={<Swap id={detail} className="block" inner="block truncate">{detail}</Swap>}
      actions={<Actions><Fade key={connecting ? "connecting" : !configured ? "keys" : account ? "account" : "connect"}>{
        connecting ? (
          <div className="flex items-center gap-2">
            <LoaderCircle aria-hidden className="size-3.5 text-muted-foreground motion-safe:animate-spin" />
            <Button variant="ghost" size="sm" onClick={() => void useStore.getState().cancelSyncConnect()}>Cancel</Button>
          </div>
        ) : !configured ? (
          <RowActions away={editing}>
            <Button ref={setEdit} variant="secondary" size="sm" aria-label={`Add keys for ${name}`} onClick={() => setEditing(true)}>Add keys</Button>
          </RowActions>
        ) : account ? (
          <ActionButton variant="destructive-outline" busy={busy} onClick={() => void disconnect()}>Disconnect</ActionButton>
        ) : (
          <RowActions away={editing}>
            {own_key && <Button ref={setEdit} variant="ghost" size="sm" aria-label={`Change keys for ${name}`} onClick={() => setEditing(true)}>Change keys</Button>}
            <Button variant={switches ? "secondary" : "default"} size="sm" aria-label={switches ? `Switch to ${name}` : undefined} onClick={() => void connect(provider)}>{switches ? "Switch" : "Connect"}</Button>
          </RowActions>
        )
      }</Fade></Actions>}
    >
      <ErrorLine>{connecting ? "" : error || signInError}</ErrorLine>
      <AnimatePresence initial={false}>
        {editing && !connecting && <Panel key="keys"><KeysForm provider={provider} onDone={done} /></Panel>}
      </AnimatePresence>
    </Item>
  );
}

/** The user's own app at the service, for builds that don't come with Glade's. */
function KeysForm({ provider, onDone }: { provider: SyncProvider; onDone: () => void }) {
  const { id, name, own_key } = provider;
  const fields = KEYS[id];
  const [key, setKey] = useState(own_key ?? "");
  const [secret, setSecret] = useState("");
  const { busy, error, attempt } = useAttempt();
  const { setSyncKeys, removeSyncKeys } = useStore.getState();

  const save = () => attempt(async () => {
    await setSyncKeys(id, key.trim(), secret.trim());
    onDone();
    // An account that was connected before goes on with them.
    if (!provider.account) void connect(provider);
  });
  const remove = async () => {
    const yes = await confirmDialog({
      title: `Remove the keys for ${name}?`,
      message: `Glade forgets them on this computer. They stay valid at ${name}, and you need the same ones to reach your synced folders again.`,
      confirmLabel: "Remove keys",
      destructive: true,
    });
    if (yes) await attempt(async () => { await removeSyncKeys(id); onDone(); });
  };

  return (
    <form
      aria-label={`Keys for ${name}`}
      onSubmit={(event) => { event.preventDefault(); void save(); }}
    >
      <p className="text-[12px] leading-[1.5] text-muted-foreground">
        Use the same keys on all your computers: Glade only sees folders synced with them.{" "}
        <button type="button" className="rounded-sm text-foreground underline underline-offset-2" onClick={() => void openUrl(KEYS_GUIDE).catch(() => {})}>How to get them</button>
      </p>
      <Label htmlFor={`${id}-key`} className="mt-3 mb-1 block text-[12px]">{fields.id}</Label>
      <Input id={`${id}-key`} autoFocus autoComplete="off" spellCheck={false} className="h-8 bg-tile md:text-[13px]" value={key} onChange={(event) => setKey(event.target.value)} />
      {fields.secret && (
        <>
          <Label htmlFor={`${id}-secret`} className="mt-3 mb-1 block text-[12px]">{fields.secret}</Label>
          <Input id={`${id}-secret`} type="password" autoComplete="off" className="h-8 bg-tile md:text-[13px]" value={secret} onChange={(event) => setSecret(event.target.value)} />
        </>
      )}
      {error && <p role="alert" className="mt-2 text-[12px] leading-[1.5] text-destructive">{error}</p>}
      <div className={PANEL_ACTIONS}>
        {own_key && <Button type="button" variant="ghost" size="sm" disabled={busy} className="mr-auto -ml-3 text-destructive hover:text-destructive" onClick={() => void remove()}>Remove keys</Button>}
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onDone}>Cancel</Button>
        <ActionButton type="submit" variant="default" busy={busy} disabled={!key.trim() || (!!fields.secret && !secret.trim())}>{provider.account ? "Save" : "Save and connect"}</ActionButton>
      </div>
    </form>
  );
}

/**
 * Whether the open folder syncs, and how that stands. `provider` is the service connected now, `own` the one it
 * syncs with: the same, unless that is signed out. Off means forgotten: the files stay on both sides, and turned on
 * again it is set up afresh: it asks which folder there to sync with, and nothing syncs before that is answered.
 * With none there yet it just makes one. To stop for a while there is the pause, in the sidebar.
 */
function CurrentFolder({ root, folder, provider, own, folders }: {
  root: string; folder: SyncFolder | null; provider?: SyncProvider; own?: SyncProvider; folders?: SyncRemoteFolder[];
}) {
  const name = baseName(root);
  const now = useMinuteClock();
  const { busy, error, attempt } = useAttempt();
  // Where it synced until it was turned off, also under another name.
  const before = useStore((s) => s.syncedBefore[root]);
  // The folders there, while one is to be picked, and the one that was: null for a new one.
  const [choices, setChoices] = useState<SyncRemoteFolder[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Asked once both sides turn out to have files that aren't all the same.
  const [merge, setMerge] = useState<{ remoteId: string; preview: SyncPreview } | null>(null);
  // Found while it moved here from another service.
  const found = useStore((s) => (s.syncMove?.root === root ? s.syncMove.merge : undefined));
  useEffect(() => {
    if (found) setMerge(found);
  }, [found]);

  const { disableSync, enableSync, previewSync, listSyncFolders, reviewSync } = useStore.getState();
  const enable = async (remoteId: string | null) => {
    await enableSync(provider!.id, remoteId);
    setMerge(null);
    setChoices(null);
  };
  const turnOn = async (remoteId: string | null) => {
    if (remoteId) {
      const preview = await previewSync(provider!.id, remoteId);
      if (mergesFolders(preview)) return setMerge({ remoteId, preview });
    }
    await enable(remoteId);
  };
  const setUp = async (all: SyncRemoteFolder[]) => {
    if (!all.length) return enable(null);
    setPicked(null);
    setChoices(all);
  };
  const pick = (remoteId: string | null) => {
    setPicked(remoteId);
    void attempt(() => turnOn(remoteId));
  };
  const turnOff = async () => {
    if (folder || found) await disableSync();
    setMerge(null);
    setChoices(null);
  };
  const setUpAgain = async () => {
    const { remote_id, remote_name } = folder!;
    await disableSync();
    const all = await listSyncFolders(provider!.id);
    const there = all.find((f) => f.id === remote_id) ?? all.find((f) => f.name === (remote_name || name));
    await (there ? turnOn(there.id) : setUp(all));
  };

  const asks = folder ? null : merge;
  const chooses = folder || asks ? null : choices;
  // Most likely the one, so it comes first.
  const likely = chooses?.find((f) => f.id === before) ?? chooses?.find((f) => f.name === name);
  const state = folder?.state;
  const last = folder && lastSynced(folder, now);
  const progress = folder && syncProgress(folder);
  const note = folder && state !== "needs_review" ? syncNote(folder) : null;
  const byHand = state && syncByHand(state);
  const service = own?.name ?? "your cloud storage";
  // The one thing there is to do about its state.
  const todo: { label: string; act: () => void; icon?: boolean } | null | undefined = !folder ? null
    : folder.stuck ? provider && { label: "Set up again", act: () => void attempt(setUpAgain) }
    : state === "signed_out" ? { label: "Connect again", act: () => void useStore.getState().connectSync(folder.provider) }
    : state === "paused" ? { label: "Resume", act: () => void useStore.getState().pauseSync(false) }
    : byHand ? { label: byHand, icon: true, act: () => void useStore.getState().syncNow() }
    : null;

  return (
    <section aria-label="Current folder">
      <Row
        label={
          <span className="flex items-center gap-[7px] font-semibold">
            Sync this folder
            <AnimatePresence initial={false}>{state && <Fade><SyncPill state={state} /></Fade>}</AnimatePresence>
          </span>
        }
        hint={
          <>
            <AnimatePresence initial={false}>
              {folder?.remote_name && folder.remote_name !== name && own && <Reveal key="where"><p className="truncate pb-0.5">Syncs with “{folder.remote_name}” in {own.name}</p></Reveal>}
              {note && <Reveal key={state}><p className={cn("pb-0.5 break-words", state === "error" && "text-control-danger")}>{note}</p></Reveal>}
            </AnimatePresence>
            <Swap id={!folder ? "off" : progress ? "progress" : "last"} className="block tabular-nums" inner="block">
              {!folder ? [`Keeps its files the same in ${provider!.name}, except hidden ones.`, LIMITS[provider!.id]].filter(Boolean).join(" ") : progress ?? (last ? `Last synced ${last}` : "Not synced yet")}
            </Swap>
          </>
        }
      >
        <div className="flex items-center gap-3">
          <Actions>
            {todo && (
              <Fade key={todo.label}>
                {todo.icon
                  ? <AgainButton label={todo.label} disabled={busy} onClick={todo.act} />
                  : <Button variant="outline" size="sm" disabled={busy || own?.connecting} onClick={todo.act}>{todo.label}</Button>}
              </Fade>
            )}
          </Actions>
          <Switch
            aria-label="Sync this folder"
            checked={!!folder || !!asks || !!chooses || busy}
            // While it works it stays as it looks: dimmed for that moment it would flicker.
            aria-busy={busy || undefined}
            onCheckedChange={(on) => { if (!busy) void attempt(() => (on ? (folders ? Promise.resolve(folders) : listSyncFolders(provider!.id)).then(setUp) : turnOff())); }}
          />
        </div>
      </Row>
      {/* Laid over the room under the text, so nothing moves when a sync starts. */}
      <div className="relative">
        <AnimatePresence initial={false}>
          {folder && progress && <Fade key="progress"><SyncProgress folder={folder} side="bottom" className="inset-x-0 -bottom-1" /></Fade>}
        </AnimatePresence>
      </div>
      <ErrorLine className="pb-2">{chooses || asks ? "" : error}</ErrorLine>
      <AnimatePresence initial={false}>
        {folder && state === "needs_review" && (
          <Panel key="review" className="mx-0">
            <p className="text-[12px] leading-[1.5]">{reviewText(folder, service)}</p>
            <p className="mt-1 text-[12px] leading-[1.5] text-muted-foreground">Keeping them brings them back on the side where they are missing. Deleted files go to the trash.</p>
            {folder.deletions && (
              <div className="mt-1.5">
                <FileList
                  label={listLabel("Show the files", folder.deletions.files_here.length + folder.deletions.files_there.length, folder.deletions.here + folder.deletions.there)}
                  files={[
                    ...folder.deletions.files_here.map((path) => ({ path, note: "On this computer" })),
                    ...folder.deletions.files_there.map((path) => ({ path, note: `In ${service}` })),
                  ]}
                />
              </div>
            )}
            <div className={PANEL_ACTIONS}>
              <Button variant="destructive-outline" size="sm" disabled={busy} onClick={() => void attempt(() => reviewSync(true))}>Delete them</Button>
              <ActionButton variant="default" busy={busy} onClick={() => void attempt(() => reviewSync(false))}>Keep them</ActionButton>
            </div>
          </Panel>
        )}
        {chooses && (
          <Panel key="choose" role="group" aria-label="Choose the folder to sync with" className="mx-0">
            <p className="text-[12px] leading-[1.5]">Which folder in {provider!.name} should it sync with? Syncing starts once you pick one.</p>
            <div className="-mx-2 mt-1.5 max-h-64 overflow-y-auto">
              {likely && <Choice kind="here" hint={likely.id === before ? "Synced with this folder before" : "Has the same name as this folder"} busy={busy && picked === likely.id} disabled={busy} onClick={() => pick(likely.id)}>{likely.name}</Choice>}
              <Choice kind="new" hint={`Makes “${name}” in ${provider!.name}`} busy={busy && picked === null} disabled={busy} onClick={() => pick(null)}>A new folder</Choice>
              {chooses.filter((f) => f !== likely).map((f) => <Choice key={f.id} kind="here" busy={busy && picked === f.id} disabled={busy} onClick={() => pick(f.id)}>{f.name}</Choice>)}
            </div>
            <PanelError>{error}</PanelError>
            <div className={cn(PANEL_ACTIONS, "mt-2")}><Button variant="ghost" size="sm" disabled={busy} onClick={() => void attempt(turnOff)}>Cancel</Button></div>
          </Panel>
        )}
        {asks && (
          <Panel key="merge" role="group" aria-label="Merge the folders" className="mx-0">
            <MergeText preview={asks.preview} service={provider!.name}>This folder and {choices?.find((f) => f.id === asks.remoteId) ? `“${choices.find((f) => f.id === asks.remoteId)!.name}”` : "the one"} in {provider!.name} both have files. Merging them deletes nothing:</MergeText>
            <PanelError>{error}</PanelError>
            <div className={PANEL_ACTIONS}>
              {choices
                ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => setMerge(null)}>Back</Button>
                : <Button variant="ghost" size="sm" disabled={busy} onClick={() => void attempt(turnOff)}>Don't sync</Button>}
              <ActionButton variant="default" busy={busy} onClick={() => void attempt(() => enable(asks.remoteId))}>Merge and sync</ActionButton>
            </div>
          </Panel>
        )}
        {folder && folder.skipped.length > 0 && (
          <Reveal key="skipped">
            <FileList label={`${countFiles(folder.skipped.length)} left out`} files={folder.skipped.map(({ path, reason }) => ({ path, note: reason }))} />
          </Reveal>
        )}
      </AnimatePresence>
    </section>
  );
}

type Kept = { folders?: SyncRemoteFolder[]; error?: string; busy?: boolean; reload: () => void };

/** The folders at the connected service. Asked for again once the open folder gets one there, or leaves it (`own`). */
function useKeptFolders(provider: SyncProvider | undefined, own?: string): Kept {
  const id = provider?.id;
  const account = provider?.account?.id;
  const [list, setList] = useState<{ of?: string; folders?: SyncRemoteFolder[]; error?: string; busy?: boolean }>({});
  const of = id && `${id} ${account}`;
  const load = useCallback(async (alive: () => boolean) => {
    if (!id) return;
    setList((list) => ({ ...(list.of === of && list), of, busy: true }));
    const found = await useStore.getState().listSyncFolders(id).then((folders) => ({ folders }), (cause) => ({ error: String(cause) }));
    if (alive()) setList({ of, ...found });
  }, [id, of]);
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load, own]);
  // Another account's are not these.
  return { ...(list.of === of && list), reload: () => void load(() => true) };
}

/** The other folders the connected service keeps, to bring here. */
function KeptFolders({ provider, own, kept: { folders, error, busy, reload } }: { provider: SyncProvider; own?: string; kept: Kept }) {
  const [getting, setGetting] = useState<string | null>(null);
  const others = folders?.filter((folder) => folder.id !== own);
  return (
    <AnimatePresence initial={false}>
      {(!!others?.length || error || (others && !own)) && (
        <Reveal key="others"><div className="pt-8"><Section heading={`Get a folder from ${provider.name}`}>
          {error ? (
            <Row label="Couldn't look up your folders" hint={<span role="alert" className="text-destructive">{error}</span>}>
              <AgainButton label="Try again" busy={busy} onClick={reload} />
            </Row>
          ) : others!.length ? (
            <div className="assistant-agent-list mt-2">{others!.map((folder) => (
              <RemoteRow
                key={folder.id} provider={provider} folder={folder}
                getting={getting === folder.id} setGetting={(on) => setGetting(on ? folder.id : null)}
              />
            ))}</div>
          ) : (
            <Row label="No folders there yet" hint="Open a folder in Glade to sync it." />
          )}
        </Section></div></Reveal>
      )}
    </AnimatePresence>
  );
}

/**
 * A folder kept there, and where it goes on this computer: a new folder, or one that is already here. Picking is all
 * it takes, unless the one picked has files of its own: then it says first what mixes.
 */
function RemoteRow({ provider, folder, getting, setGetting }: {
  provider: SyncProvider; folder: SyncRemoteFolder; getting: boolean; setGetting: (on: boolean) => void;
}) {
  const home = useStore((s) => s.homeDir);
  const { busy, error, attempt } = useAttempt();
  const [picked, setPicked] = useState<"new" | "here" | null>(null);
  const [merge, setMerge] = useState<{ path: string; preview: SyncPreview } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { downloadSync, fillSync, previewSync } = useStore.getState();

  const show = (on: boolean) => {
    setMerge(null);
    setGetting(on);
    if (!on) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  const pick = (what: typeof picked, work: () => Promise<unknown>) => {
    setPicked(what);
    void attempt(work);
  };
  /** Shows it: it fills once it is open. */
  const done = async (path: string) => {
    setMerge(null);
    setGetting(false);
    const store = useStore.getState();
    store.setSettingsOpen(false);
    await store.openPath(path);
  };
  const choose = async (title: string) => {
    const path = await open({ directory: true, multiple: false, title });
    return typeof path === "string" ? path : null;
  };
  const make = async () => {
    const parent = await choose(`Choose where to put “${folder.name}”`);
    if (parent) await done(await downloadSync(provider.id, folder, parent));
  };
  const fill = async (path: string | null) => {
    if (!path) return;
    const preview = await previewSync(provider.id, folder.id, path);
    // Anything of its own there would go up as well.
    if (preview.only_here + preview.newer_here + preview.newer_there > 0) return setMerge({ path, preview });
    await done(await fillSync(provider.id, folder.id, path));
  };

  return (
    <Item
      icon={FOLDER_ICON}
      name={folder.name}
      actions={
        <RowActions away={getting}>
          <Button ref={button} variant="outline" size="sm" aria-label={`Download ${folder.name}`} aria-expanded={getting} onClick={() => show(true)}>Download</Button>
        </RowActions>
      }
    >
      <AnimatePresence initial={false}>
        {getting && !merge && (
          <Panel key="where" role="group" aria-label={`Where to put ${folder.name}`}>
            <p className="text-[12px] leading-[1.5]">Where should it go on this computer?</p>
            <div className="-mx-2 mt-1.5">
              <Choice kind="new" hint={`Makes “${folder.name}” in a place you choose`} busy={busy && picked === "new"} disabled={busy} onClick={() => pick("new", make)}>A new folder</Choice>
              <Choice kind="here" hint="Empty, or with files to merge" busy={busy && picked === "here"} disabled={busy} onClick={() => pick("here", async () => fill(await choose(`Choose the folder to sync with “${folder.name}”`)))}>A folder you already have</Choice>
            </div>
            <PanelError>{error}</PanelError>
            <div className={cn(PANEL_ACTIONS, "mt-2")}><Button variant="ghost" size="sm" disabled={busy} onClick={() => show(false)}>Cancel</Button></div>
          </Panel>
        )}
        {getting && merge && (
          <Panel key="merge" role="group" aria-label="Merge the folders">
            <MergeText preview={merge.preview} service={provider.name}><span className="font-medium break-all">{shortenPath(merge.path, home)}</span> already has files. Merging deletes nothing:</MergeText>
            <PanelError>{error}</PanelError>
            <div className={PANEL_ACTIONS}>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setMerge(null)}>Back</Button>
              <ActionButton variant="default" busy={busy} onClick={() => void attempt(async () => done(await fillSync(provider.id, folder.id, merge.path)))}>Merge and sync</ActionButton>
            </div>
          </Panel>
        )}
      </AnimatePresence>
    </Item>
  );
}

const PanelError = ({ children }: { children: string }) =>
  children ? <p role="alert" className="mt-2 text-[12px] leading-[1.5] break-words text-destructive">{children}</p> : null;

/** What a merge does, under a line that says what is merged. */
const MergeText = ({ preview, service, children }: { preview: SyncPreview; service: string; children: React.ReactNode }) => (
  <>
    <p className="text-[12px] leading-[1.5]">{children}</p>
    <ul className="mt-1 list-disc pl-4 text-[12px] leading-[1.5] text-muted-foreground tabular-nums">
      {mergeLines(preview, service).map((line) => <li key={line}>{line}</li>)}
    </ul>
    {preview.differing.length > 0 && (
      <div className="mt-1.5">
        <FileList label={listLabel("Show the files that differ", preview.differing.length, preview.newer_here + preview.newer_there)} files={preview.differing.map((path) => ({ path }))} />
      </div>
    )}
  </>
);

/** One of a few to pick from. Picking is all it takes. */
function Choice({ kind, hint, busy, children, ...props }: React.ComponentProps<"button"> & { kind: "new" | "here"; hint?: string; busy: boolean }) {
  return (
    <button type="button" {...props} aria-busy={busy || undefined} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left outline-none transition-colors duration-100 hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset">
      {kind === "new" ? <ActionIcon action="new-folder" line={FolderPlus} className="size-5 shrink-0" /> : <KindIcon kind="folder" className="size-5 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px]">{children}</span>
        {hint && <span className="block truncate text-[12px] text-muted-foreground">{hint}</span>}
      </span>
      {busy ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 text-muted-foreground motion-safe:animate-spin" /> : <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />}
    </button>
  );
}
