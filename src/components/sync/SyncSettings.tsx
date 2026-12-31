import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronRight, LoaderCircle, Pause, Play, RefreshCw } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tip } from "@/components/ui/tooltip";
import { confirmDialog } from "@/components/ConfirmDialog";
import { KindIcon } from "@/components/KindIcon";
import { Row, Section } from "@/components/SettingsParts";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncProgress } from "@/components/sync/SyncProgress";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { baseName } from "@/lib/paths";
import { useMinuteClock } from "@/lib/relativeTime";
import { countFiles, lastSynced, mergeLines, mergesFolders, reviewText, syncNote, syncProgress, syncsElsewhere, syncStateLabel } from "@/lib/syncStatus";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import type { SyncFolder, SyncPreview, SyncProvider, SyncProviderId, SyncRemoteFolder, SyncState } from "@/types";

/** What a service leaves out, where it is less than all of what is in the folder there. */
const LIMITS: Partial<Record<SyncProviderId, string>> = {
  google_drive: "Files added to Google Drive by hand aren't picked up.",
};

/** Glade's own place at each service. */
const PLACES: Record<SyncProviderId, string> = { google_drive: "Google Drive / Glade", dropbox: "Dropbox / Apps / Glade" };

/** Where a folder is at the service. At Dropbox the place has the name of the app, which with own keys only the user knows. */
const placeOf = ({ id, own_key }: SyncProvider, folder: string) =>
  `${id === "dropbox" && own_key ? "Dropbox / Apps / your app" : PLACES[id]} / ${folder}`;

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
 * Gentler than the app's usual curve: that one creeps through its last pixels long after the panel looks open,
 * and what is below it is seen to settle in steps.
 */
const EASE_PANEL = [0.25, 0.46, 0.45, 0.94] as const;

/**
 * Something to fill in or decide, under the item it belongs to. What it is for is the primary action, at the right.
 * It grows out of the row and shrinks back into it, inside an `AnimatePresence`.
 */
function Panel({ children, ...props }: { children: React.ReactNode; role?: string; "aria-label"?: string }) {
  const present = useIsPresent();
  const reduceMotion = useReducedMotion();
  const away = reduceMotion ? { opacity: 0 } : { height: 0, marginTop: 0, marginBottom: 0, opacity: 0 };
  return (
    <motion.div
      {...props}
      // On its way out it can't be answered any more.
      {...(!present && { inert: "" })}
      initial={away}
      animate={{ height: "auto", marginTop: 4, marginBottom: 12, opacity: 1, transition: { duration: 0.2, ease: EASE_PANEL } }}
      exit={{ ...away, transition: { duration: 0.14, ease: EASE_PANEL } }}
      // Runs the fade in step with the height. Left to WebKit, one without the other flashes as it ends.
      onUpdate={() => {}}
      // Clipped rather than hidden, or the field that takes the focus scrolls the box while it is still small.
      className="mx-3.5 overflow-clip rounded-lg bg-foreground/[0.04]"
    >
      <div className="p-4">{children}</div>
    </motion.div>
  );
}
const PANEL_ACTIONS = "mt-4 flex items-center justify-end gap-2";

/** The buttons of a row, away while its panel is open. They keep their room, so the row stays as it is. */
const RowActions = ({ away, children }: { away: boolean; children: React.ReactNode }) =>
  <div className={cn("flex gap-2 duration-100", away ? "invisible opacity-0 transition-[opacity,visibility]" : "transition-opacity")}>{children}</div>;

const ErrorLine = ({ children }: { children: string }) =>
  children ? <p role="alert" className={cn(UNDER_ITEM, "text-[12px] leading-[1.5] break-words text-destructive")}>{children}</p> : null;

/** Keeps its width while it works: the spinner stands where the label was. */
function ActionButton({ busy, disabled, children, ...props }: React.ComponentProps<typeof Button> & { busy?: boolean }) {
  return (
    <Button variant="outline" size="sm" disabled={busy || disabled} aria-busy={busy || undefined} {...props}>
      {busy && <LoaderCircle aria-hidden className="absolute size-3.5 motion-safe:animate-spin" />}
      <span className={cn(busy && "opacity-0")}>{children}</span>
    </Button>
  );
}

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

/** One account or folder, as the agents look in Settings → AI: a mark, a name with its state in a pill, a quiet line, its actions. */
function Item({ icon, name, state, tone, detail, actions, children }: {
  icon: React.ReactNode; name: string; state?: string | null; tone?: "ready" | "attention" | "error"; detail?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="assistant-agent-item">
      <div className="assistant-agent-row">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="assistant-agent-name"><span className="truncate">{name}</span>{state && <span role="status" className="assistant-agent-state" data-tone={tone}>{state}</span>}</div>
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
/** One of an item's quieter actions. Always drawn in lines, which take the button's color. */
const IconAction = ({ label, className, children, ...props }: React.ComponentProps<typeof Button> & { label: string }) =>
  <Tip label={label}><Button variant="ghost" size="icon-sm" aria-label={label} {...props} className={cn("text-muted-foreground hover:text-foreground", className)}>{children}</Button></Tip>;
/** Below an item's row, in line with its text. */
const UNDER_ITEM = "pr-3.5 pb-3 pl-15";

/** Named only up to a point. */
const listLabel = (what: string, listed: number, all: number) => (listed < all ? `${what} (the first ${listed})` : what);

/** The service a folder was left with when Glade switched to another. */
interface Former { folder: SyncFolder; service: string }

/** Sign in to a service. Glade uses one at a time, so with another connected it says first what that means, and takes the open folder along. */
async function connect({ id, name }: SyncProvider) {
  const { sync, target, connectSync, moveSync } = useStore.getState();
  const current = sync?.providers.find((p) => p.account && p.id !== id)?.name;
  if (!current) return connectSync(id);
  // A paused one would start again.
  const along = target?.kind === "folder" && sync?.folder && sync.folder.state !== "paused";
  const yes = await confirmDialog({
    title: `Switch to ${name}?`,
    message: `Glade syncs with one service at a time, so ${current} is disconnected once you're signed in. `
      + (along ? `“${baseName(target.path)}” then syncs with ${name} instead. Other synced folders wait until you open them and choose to sync them. ` : `Folders that sync with ${current} wait until you open them and choose to sync them with ${name}. `)
      + "No files are deleted.",
    confirmLabel: `Switch to ${name}`,
  });
  if (!yes) return;
  await connectSync(id);
  // Only the one the question was about. After a sign-in that failed there is nothing to move.
  if (along && useStore.getState().target?.path === target.path) await moveSync();
}

/** Settings → Sync: the service Glade is signed in to, the open folder, and the folders kept there. */
export function SyncSettings() {
  const providers = useStore((s) => s.sync?.providers);
  const root = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const synced = useSyncFolder();
  if (!providers) return null;
  const connected = providers.find((p) => p.account && p.configured);
  const next = synced && syncsElsewhere(synced, providers);
  const own = synced && providers.find((p) => p.id === synced.provider);

  return (
    <div aria-label="Sync settings" className="flex flex-col gap-8">
      <Section heading="Accounts" description="Keep a folder the same on all your computers. Glade uses one service at a time.">
        <div className="assistant-agent-list">
          {providers.map((provider) => <AccountRow key={provider.id} provider={provider} switches={providers.some((p) => p.account && p.id !== provider.id)} />)}
        </div>
      </Section>
      {root && synced && !next && <SyncedFolder key={root} name={baseName(root)} folder={synced} provider={own ?? undefined} />}
      {connected && (
        <KeptFolders
          key={`${connected.id} ${connected.account!.id}`}
          provider={connected}
          root={root}
          synced={next ? null : synced}
          former={next && synced ? { folder: synced, service: own?.name ?? "another service" } : undefined}
        />
      )}
    </div>
  );
}

/** `switches`: another service is connected, which this one would replace. */
function AccountRow({ provider, switches }: { provider: SyncProvider; switches: boolean }) {
  const { id, name, account, connecting, configured, own_key } = provider;
  const { busy, error, attempt } = useAttempt();
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const done = () => {
    setEditing(false);
    // Back to the button that opened the form, once it is there again.
    requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }));
  };
  const signInError = useStore((s) => (s.syncSignInError?.provider === id ? s.syncSignInError.message : ""));

  const disconnect = async () => {
    const yes = await confirmDialog({
      title: `Disconnect ${name}?`,
      message: `Your folders stop syncing. Their files stay on this computer and in ${name}.`,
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
      state={account && configured && !connecting ? "Connected" : null}
      tone="ready"
      detail={detail}
      actions={
        connecting ? (
          <div className="flex items-center gap-2">
            <LoaderCircle aria-hidden className="size-3.5 text-muted-foreground motion-safe:animate-spin" />
            <Button variant="ghost" size="sm" onClick={() => void useStore.getState().cancelSyncConnect()}>Cancel</Button>
          </div>
        ) : !configured ? (
          <RowActions away={editing}>
            <Button ref={edit} variant="secondary" size="sm" aria-label={`Add keys for ${name}`} onClick={() => setEditing(true)}>Add keys</Button>
          </RowActions>
        ) : account ? (
          <ActionButton variant="destructive-outline" busy={busy} onClick={() => void disconnect()}>Disconnect</ActionButton>
        ) : (
          <RowActions away={editing}>
            {own_key && <Button ref={edit} variant="ghost" size="sm" aria-label={`Change keys for ${name}`} onClick={() => setEditing(true)}>Change keys</Button>}
            <Button variant={switches ? "secondary" : "default"} size="sm" aria-label={switches ? `Switch to ${name}` : undefined} onClick={() => void connect(provider)}>{switches ? "Switch" : "Connect"}</Button>
          </RowActions>
        )
      }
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

const TONES: Partial<Record<SyncState, "ready" | "attention" | "error">> = { synced: "ready", signed_out: "attention", needs_review: "attention", error: "error" };

/** The open folder, once it syncs: a single item, with the actions its state calls for. */
function SyncedFolder({ name, folder, provider }: { name: string; folder: SyncFolder; provider?: SyncProvider }) {
  const now = useMinuteClock();
  const again = useAttempt();
  const review = useAttempt();
  const service = provider?.name ?? "your cloud storage";
  const { state, skipped } = folder;
  const last = lastSynced(folder, now);
  const note = state === "needs_review" ? null : syncNote(folder);

  const answer = (apply: boolean) => void review.attempt(() => useStore.getState().reviewSync(apply));
  const paused = state === "paused";
  const setUpAgain = async () => {
    const yes = await confirmDialog({
      title: `Set up “${name}” again?`,
      message: "Glade forgets how this folder synced, so you can choose where it syncs from now on. The files stay where they are.",
      confirmLabel: "Set up again",
    });
    if (yes) await again.attempt(useStore.getState().disableSync);
  };

  return (
    <Section heading="Synced folder" description={["The latest change to a file wins.", LIMITS[folder.provider]].filter(Boolean).join(" ")}>
      <div className="assistant-agent-list">
        <Item
          icon={FOLDER_ICON}
          name={name}
          state={syncStateLabel(state)}
          tone={TONES[state]}
          detail={<span className="tabular-nums">{syncProgress(folder) ?? (last ? `Last synced ${last}` : "Not synced yet")}</span>}
          actions={
            <div className="flex shrink-0 items-center gap-1">
              {folder.stuck && <ActionButton className="mr-1" busy={again.busy} onClick={() => void setUpAgain()}>Set up again</ActionButton>}
              {state === "signed_out" && (
                <Button variant="outline" size="sm" className="mr-1" disabled={provider?.connecting} onClick={() => void useStore.getState().connectSync(folder.provider)}>Connect again</Button>
              )}
              {state !== "needs_review" && (
                <>
                  {/* It syncs by itself, so only a sync that failed has something to do by hand. */}
                  {(state === "offline" || state === "error") && !folder.stuck && (
                    <IconAction label="Sync now" onClick={() => void useStore.getState().syncNow()}><RefreshCw /></IconAction>
                  )}
                  <IconAction label={paused ? "Resume syncing" : "Pause syncing"} onClick={() => void useStore.getState().pauseSync(!paused)}>
                    {paused ? <Play /> : <Pause />}
                  </IconAction>
                </>
              )}
            </div>
          }
        >
          {/* Laid over the room under the text, so nothing moves when a sync starts. */}
          <div className="relative mr-3.5 ml-15"><SyncProgress folder={folder} side="bottom" className="inset-x-0 bottom-px" /></div>
          {note && <p className={cn(UNDER_ITEM, "text-[12px] leading-[1.5] break-words text-muted-foreground")}>{note}</p>}
          <ErrorLine>{again.error}</ErrorLine>
          <AnimatePresence initial={false}>
          {state === "needs_review" && (
            <Panel key="review">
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
                <Button variant="destructive-outline" size="sm" disabled={review.busy} onClick={() => answer(true)}>Delete them</Button>
                <ActionButton variant="default" busy={review.busy} onClick={() => answer(false)}>Keep them</ActionButton>
              </div>
            </Panel>
          )}
          </AnimatePresence>
          <ErrorLine>{review.error}</ErrorLine>
          {skipped.length > 0 && (
            <div className={UNDER_ITEM}>
              <FileList label={`${countFiles(skipped.length)} left out`} files={skipped.map(({ path, reason }) => ({ path, note: reason }))} />
            </div>
          )}
        </Item>
      </div>
    </Section>
  );
}

/** What the connected service keeps: a folder there for the open one, and the others, to bring here. */
function KeptFolders({ provider, root, synced, former }: { provider: SyncProvider; root: string | null; synced: SyncFolder | null; former?: Former }) {
  const { id, name } = provider;
  const [{ folders, error, busy }, setList] = useState<{ folders?: SyncRemoteFolder[]; error?: string; busy?: boolean }>({});
  const load = useCallback(async (alive: () => boolean) => {
    setList((list) => ({ ...list, busy: true }));
    const found = await useStore.getState().listSyncFolders(id).then((folders) => ({ folders }), (cause) => ({ error: String(cause) }));
    if (alive()) setList(found);
  }, [id]);

  // Again once the open folder gets a folder there, or leaves it.
  const own = synced?.remote_id;
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load, own]);

  const others = folders?.filter((folder) => folder.id !== own);
  const about = former ? `It synced with ${former.service} before you switched. Sync it with ${name} to go on.` : "Syncs every file except hidden ones.";
  return (
    <>
      {root && !synced && (
        <Section heading="Current folder" description={[about, LIMITS[id]].filter(Boolean).join(" ")}>
          <div className="assistant-agent-list"><EnableRow key={root} provider={provider} root={root} folders={folders} former={former} /></div>
        </Section>
      )}
      {(!!others?.length || error || (others && !root)) && (
        <Section heading={`Get a folder from ${name}`} description="Downloads it to this computer and keeps it synced.">
          {error ? (
            <Row label="Couldn't look up your folders" hint={<span role="alert" className="text-destructive">{error}</span>}>
              <ActionButton busy={busy} onClick={() => void load(() => true)}>Try again</ActionButton>
            </Row>
          ) : others!.length ? (
            <div className="assistant-agent-list">{others!.map((folder) => <RemoteRow key={folder.id} provider={id} folder={folder} />)}</div>
          ) : (
            <Row label="No folders there yet" hint="Open a folder in Glade to sync it." />
          )}
        </Section>
      )}
    </>
  );
}

const NEW = "new";

/** `former`: it syncs with a service that is no longer connected, and moves over. */
function EnableRow({ provider, root, folders, former }: { provider: SyncProvider; root: string; folders?: SyncRemoteFolder[]; former?: Former }) {
  const name = baseName(root);
  const now = useMinuteClock();
  const [picked, setPicked] = useState<string | null>(null);
  const { busy: trying, error, attempt } = useAttempt();
  const moving = useStore((s) => s.syncMoving);
  const busy = trying || moving;
  // One of the same name is most likely this folder, from another computer.
  const choice = picked ?? folders?.find((folder) => folder.name === name)?.id ?? NEW;
  const existing = folders?.find((folder) => folder.id === choice);
  // Asked once both sides turn out to have files that aren't all the same.
  const [merge, setMerge] = useState<SyncPreview | null>(null);
  const pending = useStore((s) => s.syncMerge);
  useEffect(() => {
    if (!pending) return;
    if (pending.root === root) {
      setPicked(pending.remoteId);
      setMerge(pending.preview);
    }
    useStore.setState({ syncMerge: null });
  }, [pending, root]);
  const enable = () => useStore.getState().enableSync(provider.id, existing?.id ?? null);
  const start = () => attempt(async () => {
    if (existing) {
      const preview = await useStore.getState().previewSync(provider.id, existing.id);
      if (mergesFolders(preview)) return setMerge(preview);
    }
    await enable();
  });

  const last = former && lastSynced(former.folder, now);
  return (
    <Item
      icon={FOLDER_ICON}
      name={name}
      detail={last ? `Last synced with ${former.service} ${last}` : placeOf(provider, existing?.name ?? name)}
      actions={
        // Not before the folders are known: it could make a second one for a folder already there.
        <RowActions away={!!merge}>
          <ActionButton busy={busy && !merge} disabled={!folders} onClick={() => void start()}>{former ? `Sync with ${provider.name}` : "Sync this folder"}</ActionButton>
        </RowActions>
      }
    >
      <AnimatePresence initial={false}>
      {merge && existing && (
        <Panel key="merge" role="group" aria-label="Merge the folders">
          <p className="text-[12px] leading-[1.5]">“{name}” and “{existing.name}” in {provider.name} both have files. Merging them deletes nothing:</p>
          <ul className="mt-1 list-disc pl-4 text-[12px] leading-[1.5] text-muted-foreground tabular-nums">
            {mergeLines(merge, provider.name).map((line) => <li key={line}>{line}</li>)}
          </ul>
          {merge.differing.length > 0 && (
            <div className="mt-1.5">
              <FileList label={listLabel("Show the files that differ", merge.differing.length, merge.newer_here + merge.newer_there)} files={merge.differing.map((path) => ({ path }))} />
            </div>
          )}
          <div className={PANEL_ACTIONS}>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setMerge(null)}>Cancel</Button>
            <ActionButton variant="default" busy={busy} onClick={() => void attempt(enable)}>Merge and sync</ActionButton>
          </div>
        </Panel>
      )}
      </AnimatePresence>
      <ErrorLine>{error}</ErrorLine>
      {!!folders?.length && (
        <div className="pr-3.5 pb-1.5 pl-15">
          <Row
            label={`Folder in ${provider.name}`}
            hint={existing ? "If both have files, Glade shows what merging does before it starts." : "It is filled with the files from this computer."}
          >
            <Select value={choice} onValueChange={(id) => { setPicked(id); setMerge(null); }} disabled={busy}>
              <SelectTrigger size="sm" aria-label={`Folder in ${provider.name}`} className="w-48 text-[13px]">
                <SelectValue><span className="truncate">{existing?.name ?? `New folder “${name}”`}</span></SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" align="end" collisionPadding={8} className="max-h-72 max-w-72">
                <SelectItem value={NEW} className="text-[13px] *:[span]:last:min-w-0"><span className="truncate">New folder “{name}”</span></SelectItem>
                <SelectSeparator />
                {folders.map((folder) => <SelectItem key={folder.id} value={folder.id} className="text-[13px] *:[span]:last:min-w-0"><span className="truncate">{folder.name}</span></SelectItem>)}
              </SelectContent>
            </Select>
          </Row>
        </div>
      )}
    </Item>
  );
}

function RemoteRow({ provider, folder }: { provider: SyncProviderId; folder: SyncRemoteFolder }) {
  const { busy, error, attempt } = useAttempt();
  const download = () => attempt(async () => {
    const parent = await open({ directory: true, multiple: false, title: `Choose where to put “${folder.name}”` });
    if (typeof parent !== "string") return;
    const store = useStore.getState();
    const path = await store.downloadSync(provider, folder, parent);
    store.setSettingsOpen(false);
    await store.openPath(path);
  });
  return (
    <Item
      icon={FOLDER_ICON}
      name={folder.name}
      actions={<ActionButton busy={busy} aria-label={`Download ${folder.name}`} onClick={() => void download()}>Download</ActionButton>}
    >
      <ErrorLine>{error}</ErrorLine>
    </Item>
  );
}
