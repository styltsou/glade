import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronRight, CircleStop, LoaderCircle, MoreHorizontal, Pause } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineSeparator } from "@/components/ui/separator";
import { ActionIcon } from "@/components/ActionIcon";
import { confirmDialog } from "@/components/ConfirmDialog";
import { KindIcon } from "@/components/KindIcon";
import { Row, Section } from "@/components/SettingsParts";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncProgress } from "@/components/sync/SyncProgress";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { baseName } from "@/lib/paths";
import { useMinuteClock } from "@/lib/relativeTime";
import { countFiles, lastSynced, mergeLines, mergesFolders, reviewText, syncNote, syncProgress, syncStateLabel } from "@/lib/syncStatus";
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
const placeOf = (id: SyncProviderId, provider: SyncProvider | undefined, folder: string) =>
  `${id === "dropbox" && provider?.own_key ? "Dropbox / Apps / your app" : PLACES[id]} / ${folder}`;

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
        <span className="assistant-agent-icon">{icon}</span>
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
const FOLDER_ICON = <KindIcon kind="folder" className="size-[18px] text-muted-foreground" />;
/** Below an item's row, in line with its text. */
const UNDER_ITEM = "pr-3.5 pb-3 pl-15";

/** Named only up to a point. */
const listLabel = (what: string, listed: number, all: number) => (listed < all ? `${what} (the first ${listed})` : what);

/** Settings → Sync: the services Glade is signed in to, the open folder, and the folders kept there. */
export function SyncSettings() {
  const providers = useStore((s) => s.sync?.providers);
  const root = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const synced = useSyncFolder();
  if (!providers) return null;
  const connected = providers.filter((p) => p.account && p.configured);

  return (
    <div aria-label="Sync settings" className="flex flex-col gap-8">
      <Section heading="Accounts" description="Keep a folder the same on all your computers, through your own cloud storage.">
        <div className="assistant-agent-list">
          {providers.map((provider) => <AccountRow key={provider.id} provider={provider} />)}
        </div>
      </Section>
      {root && synced && (
        <SyncedFolder key={root} name={baseName(root)} folder={synced} provider={providers.find((p) => p.id === synced.provider)} />
      )}
      <KeptFolders key={connected.map((p) => `${p.id} ${p.account!.id}`).join()} providers={connected} root={root} synced={synced} />
    </div>
  );
}

function AccountRow({ provider }: { provider: SyncProvider }) {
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
      icon={<ProviderIcon provider={id} className="size-[18px]" />}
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
            <Button size="sm" onClick={() => void useStore.getState().connectSync(id)}>Connect</Button>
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
  const { setSyncKeys, removeSyncKeys, connectSync } = useStore.getState();

  const save = () => attempt(async () => {
    await setSyncKeys(id, key.trim(), secret.trim());
    onDone();
    // An account that was connected before goes on with them.
    if (!provider.account) void connectSync(id);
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

/** The open folder, once it syncs: a single item, with the one action its state calls for and the others in a menu. */
function SyncedFolder({ name, folder, provider }: { name: string; folder: SyncFolder; provider?: SyncProvider }) {
  const now = useMinuteClock();
  const stop = useAttempt();
  const review = useAttempt();
  const service = provider?.name ?? "your cloud storage";
  const { state, skipped } = folder;
  const last = lastSynced(folder, now);
  const note = state === "needs_review" ? null : syncNote(folder);

  const stopSyncing = async () => {
    const yes = await confirmDialog({
      title: `Stop syncing “${name}”?`,
      message: `Changes no longer go to ${service}. The files stay on this computer and there. If you sync the folder again later, the two sides are merged, so files deleted in the meantime come back.`,
      confirmLabel: "Stop syncing",
    });
    if (yes) await stop.attempt(useStore.getState().disableSync);
  };
  const answer = (apply: boolean) => void review.attempt(() => useStore.getState().reviewSync(apply));
  const pause = (paused: boolean) => void useStore.getState().pauseSync(paused);

  return (
    <Section heading="This folder" description={["The latest change to a file wins.", LIMITS[folder.provider]].filter(Boolean).join(" ")}>
      <div className="assistant-agent-list">
        <Item
          icon={FOLDER_ICON}
          name={name}
          state={syncStateLabel(state)}
          tone={TONES[state]}
          detail={
            <span className="flex">
              <span className="truncate">{placeOf(folder.provider, provider, folder.remote_name)}</span>
              <span className="shrink-0 whitespace-pre tabular-nums"><InlineSeparator />{syncProgress(folder) ?? (last ? `Last synced ${last}` : "Not synced yet")}</span>
            </span>
          }
          actions={
            <div className="flex shrink-0 items-center gap-1.5">
              {state === "signed_out" ? (
                <Button variant="outline" size="sm" disabled={provider?.connecting} onClick={() => void useStore.getState().connectSync(folder.provider)}>Connect again</Button>
              ) : state === "paused" ? (
                <Button variant="outline" size="sm" onClick={() => pause(false)}>Resume</Button>
              ) : state !== "needs_review" && (
                <Button variant="outline" size="sm" disabled={state === "syncing"} onClick={() => void useStore.getState().syncNow()}>Sync now</Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="More sync actions" disabled={stop.busy} className="text-muted-foreground hover:text-foreground data-[state=open]:text-foreground"><MoreHorizontal /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {(state === "syncing" || state === "synced" || state === "offline" || state === "error") && (
                    <DropdownMenuItem onSelect={() => pause(true)}><ActionIcon action="sync-pause" line={Pause} className="size-4" /> Pause syncing</DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void stopSyncing()}><ActionIcon action="sync-stop" line={CircleStop} className="size-4" /> Stop syncing</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          }
        >
          {/* Laid over the room under the text, so nothing moves when a sync starts. */}
          <div className="relative mr-3.5 ml-15"><SyncProgress folder={folder} side="bottom" className="inset-x-0 bottom-px" /></div>
          {note && <p className={cn(UNDER_ITEM, "text-[12px] leading-[1.5] break-words text-muted-foreground")}>{note}</p>}
          <ErrorLine>{stop.error}</ErrorLine>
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

/** What the connected services keep: a folder there for the open one, and the others, to bring here. */
function KeptFolders({ providers, root, synced }: { providers: SyncProvider[]; root: string | null; synced: SyncFolder | null }) {
  const [lists, setLists] = useState<Partial<Record<SyncProviderId, { folders?: SyncRemoteFolder[]; error?: string; busy?: boolean }>>>({});
  const load = useCallback(async (id: SyncProviderId, alive: () => boolean) => {
    setLists((all) => ({ ...all, [id]: { ...all[id], busy: true } }));
    const found = await useStore.getState().listSyncFolders(id).then((folders) => ({ folders }), (cause) => ({ error: String(cause) }));
    if (alive()) setLists((all) => ({ ...all, [id]: found }));
  }, []);

  // Again once the open folder gets a folder there, or leaves it.
  const own = synced?.remote_id;
  const ids = providers.map((p) => p.id).join();
  useEffect(() => {
    let current = true;
    for (const id of ids.split(",").filter(Boolean)) void load(id as SyncProviderId, () => current);
    return () => { current = false; };
  }, [load, own, ids]);

  const limits = providers.map((p) => LIMITS[p.id]).filter(Boolean);
  return (
    <>
      {root && !synced && providers.length > 0 && (
        <Section heading="This folder" description={["Syncs every file except hidden ones.", ...limits].join(" ")}>
          <div className="assistant-agent-list">
            {providers.map((provider) => (
              <EnableRow key={`${provider.id} ${root}`} provider={provider} name={baseName(root)} folders={lists[provider.id]?.folders} choose={providers.length > 1} />
            ))}
          </div>
        </Section>
      )}
      {providers.map(({ id, name }) => {
        const { folders, error, busy } = lists[id] ?? {};
        const others = folders?.filter((folder) => folder.id !== own);
        if (!others?.length && !error && !(others && !root)) return null;
        return (
          <Section key={id} heading={`Get a folder from ${name}`} description="Downloads it to this computer and keeps it synced.">
            {error ? (
              <Row label="Couldn't look up your folders" hint={<span role="alert" className="text-destructive">{error}</span>}>
                <ActionButton busy={busy} onClick={() => void load(id, () => true)}>Try again</ActionButton>
              </Row>
            ) : others!.length ? (
              <div className="assistant-agent-list">{others!.map((folder) => <RemoteRow key={folder.id} provider={id} folder={folder} />)}</div>
            ) : (
              <Row label="No folders there yet" hint="Open a folder in Glade to sync it." />
            )}
          </Section>
        );
      })}
    </>
  );
}

const NEW = "new";

/** `choose`: there is one of these for each connected service. */
function EnableRow({ provider, name, folders, choose }: { provider: SyncProvider; name: string; folders?: SyncRemoteFolder[]; choose: boolean }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { busy, error, attempt } = useAttempt();
  // One of the same name is most likely this folder, from another computer.
  const choice = picked ?? folders?.find((folder) => folder.name === name)?.id ?? NEW;
  const existing = folders?.find((folder) => folder.id === choice);
  // Asked once both sides turn out to have files that aren't all the same.
  const [merge, setMerge] = useState<SyncPreview | null>(null);
  const enable = () => useStore.getState().enableSync(provider.id, existing?.id ?? null);
  const start = () => attempt(async () => {
    if (existing) {
      const preview = await useStore.getState().previewSync(provider.id, existing.id);
      if (mergesFolders(preview)) return setMerge(preview);
    }
    await enable();
  });

  return (
    <Item
      icon={choose ? <ProviderIcon provider={provider.id} className="size-[18px]" /> : FOLDER_ICON}
      name={choose ? provider.name : name}
      detail={placeOf(provider.id, provider, existing?.name ?? name)}
      actions={
        // Not before the folders are known: it could make a second one for a folder already there.
        <RowActions away={!!merge}>
          <ActionButton busy={busy && !merge} disabled={!folders} aria-label={choose ? `Sync this folder with ${provider.name}` : undefined} onClick={() => void start()}>Sync this folder</ActionButton>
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
