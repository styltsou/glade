import { useEffect, useRef, useState } from "react";
import { CloudAlert, LogIn, Pause, Play, RefreshCw, Settings2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openSyncSettings } from "@/components/SettingsDialog";
import { ActionIcon } from "@/components/ActionIcon";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncBadge } from "@/components/sync/SyncBadge";
import { SyncProgress } from "@/components/sync/SyncProgress";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { useMinuteClock } from "@/lib/relativeTime";
import { RISE } from "@/lib/surfaces";
import { countFiles, lastSynced, reviewText, syncNote, syncByHand, syncedPart, syncProgress, syncStateLabel, syncStateTone, syncSummary } from "@/lib/syncStatus";
import { cn } from "@/lib/utils";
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
  const summary = syncSummary(folder, name, now);

  // Told from here, so that it is also told when the folder stops syncing under an open menu.
  const tell = useRef(onOpenChange);
  tell.current = onOpenChange;
  useEffect(() => {
    if (!open) return;
    tell.current?.(true);
    return () => tell.current?.(false);
  }, [open]);

  const { state } = folder;
  const last = lastSynced(folder, now);
  const lines = [
    // Synced says it all.
    state === "synced" ? null : syncProgress(folder) ?? (last && `Last synced ${last}`),
    folder.deletions ? reviewText(folder, name) : syncNote(folder),
    folder.skipped.length ? `${countFiles(folder.skipped.length)} left out. Sync settings has the list.` : null,
  ].filter((line) => line !== null);
  const toSettings = () => {
    leaving.current = true;
    openSyncSettings();
  };
  // What it does shows right here, so the menu stays.
  const stay = (act: () => Promise<void>) => (event: Event) => {
    event.preventDefault();
    void act();
  };
  const paused = state === "paused";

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
              <SyncBadge provider={folder.provider} state={state} />
            </button>
          </TooltipTrigger>
        </DropdownMenuTrigger>
        <TooltipContent side="top" align="end">{summary}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="end"
        data-no-drag
        aria-label={`${name} sync`}
        style={RISE}
        collisionPadding={6}
        className="w-62"
        onCloseAutoFocus={(event) => {
          // Settings has the focus by now.
          if (leaving.current) event.preventDefault();
          leaving.current = false;
        }}
      >
        <div className={cn("relative px-2 pt-1.5", syncedPart(folder) === null ? "pb-2" : "pb-3.5")}>
          <div className="flex items-center gap-2 text-sm font-medium">
            <ProviderIcon provider={folder.provider} />
            <span className="truncate">{name}</span>
            <span role="status" aria-live="polite" className="assistant-agent-state" data-tone={syncStateTone(state)}>{syncStateLabel(state)}</span>
          </div>
          {/* In line with the name. */}
          {lines.map((line) => <p key={line} className="mt-1 pl-6 text-xs leading-[1.5] break-words text-muted-foreground tabular-nums">{line}</p>)}
          <SyncProgress folder={folder} side="top" className="inset-x-2 bottom-0" />
        </div>
        <DropdownMenuSeparator className="mt-0" />
        {folder.stuck ? (
          <DropdownMenuItem onSelect={toSettings}><CloudAlert /> Set up again</DropdownMenuItem>
        ) : state === "signed_out" ? (
          <DropdownMenuItem onSelect={() => { toSettings(); void useStore.getState().connectSync(folder.provider); }}><LogIn /> Connect again</DropdownMenuItem>
        ) : state === "needs_review" ? (
          <DropdownMenuItem onSelect={toSettings}><CloudAlert /> Review</DropdownMenuItem>
        ) : (
          <>
            {/* It syncs by itself, so only a sync that failed has something to do by hand. */}
            {syncByHand(state) && (
              <DropdownMenuItem onSelect={stay(useStore.getState().syncNow)}>
                <ActionIcon action="sync-now" line={RefreshCw} className="size-4" /> {syncByHand(state)}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={stay(() => useStore.getState().pauseSync(!paused))}>
              <ActionIcon action={paused ? "sync-resume" : "sync-pause"} line={paused ? Play : Pause} className="size-4" /> {paused ? "Resume" : "Pause"} syncing
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onSelect={toSettings}><ActionIcon action="sync-settings" line={Settings2} className="size-4" /> Sync settings</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
