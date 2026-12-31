import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, CloudAlert, LogIn, Pause, Play, RefreshCw, Settings2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openSyncSettings } from "@/components/SettingsDialog";
import { ActionIcon } from "@/components/ActionIcon";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncBadge, SyncDot } from "@/components/sync/SyncBadge";
import { SyncProgress } from "@/components/sync/SyncProgress";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { useMinuteClock } from "@/lib/relativeTime";
import { RISE } from "@/lib/surfaces";
import { countFiles, lastSynced, reviewText, syncNote, syncProgress, syncsElsewhere, syncStateLabel, syncSummary } from "@/lib/syncStatus";
import { useStore } from "@/store";
import type { SyncFolder } from "@/types";

interface Props {
  onOpenChange?: (open: boolean) => void;
}

/** Where the open folder syncs and how that stands, beside its name. Nothing for a folder that doesn't sync. */
export function SyncIndicator(props: Props) {
  const folder = useSyncFolder();
  return folder && <Indicator folder={folder} {...props} />;
}

function Indicator({ folder, onOpenChange }: Props & { folder: SyncFolder }) {
  const name = useStore((s) => s.sync?.providers.find((p) => p.id === folder.provider)?.name ?? "Sync");
  const now = useMinuteClock();
  const [open, setOpen] = useState(false);
  const leaving = useRef(false);
  const providers = useStore((s) => s.sync?.providers);
  const next = syncsElsewhere(folder, providers ?? []);
  const moving = useStore((s) => s.syncMoving) && !!next;
  // What counts is the service Glade uses now.
  const shown = next ?? { id: folder.provider, name };
  const paused = folder.state === "paused" && !moving;
  const summary = moving ? `${shown.name}: setting up this folder` : next && !paused ? `${next.name}: this folder isn't syncing yet` : syncSummary(folder, shown.name, now);

  // Told from here, so that it is also told when the folder stops syncing under an open menu.
  const tell = useRef(onOpenChange);
  tell.current = onOpenChange;
  useEffect(() => {
    if (!open) return;
    tell.current?.(true);
    return () => tell.current?.(false);
  }, [open]);

  // A merge to decide on opens them over the menu.
  const settingsOpen = useStore((s) => s.settingsOpen);
  const isOpen = useRef(open);
  isOpen.current = open;
  useEffect(() => {
    if (!settingsOpen || !isOpen.current) return;
    leaving.current = true;
    setOpen(false);
  }, [settingsOpen]);

  const state = moving ? "syncing" : next && !paused ? "signed_out" : folder.state;
  const progress = syncProgress(folder);
  const last = lastSynced(folder, now);
  const notes = next && !paused ? [`This folder last synced with ${name}${last ? ` ${last}` : ""}.`]
    : state === "syncing" || state === "synced" ? []
    : state === "needs_review" ? [reviewText(folder, name)]
    : [syncNote(folder), last && `Last synced ${last}.`];
  if (folder.skipped.length) notes.push(`${countFiles(folder.skipped.length)} left out. Sync settings has the list.`);
  const toSettings = () => {
    leaving.current = true;
    openSyncSettings();
  };
  // What it does shows right here, so the menu stays.
  const stay = (act: () => Promise<void>) => (event: Event) => {
    event.preventDefault();
    void act();
  };
  const pause = (
    <DropdownMenuItem disabled={moving} onSelect={stay(() => useStore.getState().pauseSync(!paused))}>
      <ActionIcon action={paused ? "sync-resume" : "sync-pause"} line={paused ? Play : Pause} className="size-4" /> {paused ? "Resume" : "Pause"} syncing
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip>
        <DropdownMenuTrigger asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={summary}
              // Closing the menu gives the focus back, which is no reason to open the tooltip.
              onFocus={(event) => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault(); }}
              // Open from aria-expanded: the tooltip writes its own data-state over the menu's.
              className="press flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-foreground/[0.11] aria-expanded:text-foreground"
            >
              <SyncBadge provider={shown.id} state={state} />
            </button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent side="top" align="end">{summary}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="end"
        data-no-drag
        aria-label={`${shown.name} sync`}
        style={RISE}
        collisionPadding={6}
        className="w-62"
        onCloseAutoFocus={(event) => {
          // Settings has the focus by now.
          if (leaving.current) event.preventDefault();
          leaving.current = false;
        }}
      >
        <div className="relative px-2 pt-1.5 pb-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            <ProviderIcon provider={shown.id} />
            <span className="truncate">{shown.name}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-[13px]">
            {/* In line with the service's mark above it. */}
            <span className="flex size-4 shrink-0 items-center justify-center"><SyncDot state={state} /></span>
            <span role="status" aria-live="polite" className="shrink-0">{moving ? "Setting up…" : next && !paused ? "Not syncing yet" : syncStateLabel(state)}</span>
            {!next && (state === "syncing" || state === "synced") && (
              <span className="ml-auto truncate text-xs text-muted-foreground tabular-nums">{state === "syncing" ? progress : last}</span>
            )}
          </div>
          {notes.filter(Boolean).map((note) => <p key={note} className="mt-1 pl-6 text-xs leading-[1.5] break-words text-muted-foreground">{note}</p>)}
          <SyncProgress folder={folder} side="top" className="inset-x-2 bottom-0" />
        </div>
        <DropdownMenuSeparator className="mt-0" />
        {next && !paused ? (
          <>
            <DropdownMenuItem disabled={moving} onSelect={stay(useStore.getState().moveSync)}><ArrowRightLeft /> Sync with {next.name}</DropdownMenuItem>
            {pause}
          </>
        ) : folder.stuck ? (
          <DropdownMenuItem onSelect={toSettings}><CloudAlert /> Set up again</DropdownMenuItem>
        ) : state === "signed_out" ? (
          <DropdownMenuItem onSelect={() => { toSettings(); void useStore.getState().connectSync(folder.provider); }}><LogIn /> Connect again</DropdownMenuItem>
        ) : state === "needs_review" ? (
          <DropdownMenuItem onSelect={toSettings}><CloudAlert /> Review</DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem disabled={paused || state === "syncing"} onSelect={stay(useStore.getState().syncNow)}>
              <ActionIcon action="sync-now" line={RefreshCw} className="size-4" /> Sync now
            </DropdownMenuItem>
            {pause}
          </>
        )}
        <DropdownMenuItem onSelect={toSettings}><ActionIcon action="sync-settings" line={Settings2} className="size-4" /> Sync settings</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
