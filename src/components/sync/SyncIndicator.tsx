import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { LogIn, Pause, Play, RefreshCw, Settings2, TriangleAlert } from "lucide-react";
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
import { countFiles, lastSynced, reviewReason, syncNote, syncByHand, syncProgress, syncStateLabel, syncStateTone, syncSummary } from "@/lib/syncStatus";
import { useStore } from "@/store";
import type { SyncFolder, SyncState } from "@/types";

interface Props {
  onOpenChange?: (open: boolean) => void;
}

/** Where the open folder syncs and how that stands, beside its name. Nothing for a folder that doesn't sync. */
export function SyncIndicator(props: Props) {
  const folder = useSyncFolder();
  return folder && <Indicator folder={folder} {...props} />;
}

/** The state in words. While it syncs it pulses in time with the dot on the icon, which is in sight as well. */
function StatePill({ state, dot }: { state: SyncState; dot: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pulse = (el?: Element | null) => el?.getAnimations?.({ subtree: true }).find((a) => "animationName" in a);
    const [mine, its] = [pulse(ref.current), pulse(dot.current)];
    if (!mine || !its) return;
    // The dot has no start yet where it goes on pulsing in this very moment.
    if (its.startTime !== null) mine.startTime = its.startTime;
    else mine.currentTime = its.currentTime;
  }, [state, dot]);
  return <span ref={ref} role="status" aria-live="polite" className="assistant-agent-state" data-tone={syncStateTone(state)}>{syncStateLabel(state)}</span>;
}

function Indicator({ folder, onOpenChange }: Props & { folder: SyncFolder }) {
  const name = useStore((s) => s.sync?.providers.find((p) => p.id === folder.provider)?.name ?? "Sync");
  const now = useMinuteClock();
  const [open, setOpen] = useState(false);
  const leaving = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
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
  const progress = syncProgress(folder);
  const reason = state === "needs_review" ? reviewReason(folder, name)
    // Signed out says it all, unless it is about another account.
    : state === "signed_out" && !folder.stuck ? null : syncNote(folder);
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
              ref={trigger}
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
        <div className="px-2 pt-1.5 pb-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <ProviderIcon provider={folder.provider} />
            <span className="truncate">{name}</span>
            <StatePill state={state} dot={trigger} />
          </div>
          {/* In line with the name. */}
          <div className="pl-6 text-xs leading-[1.5] break-words text-muted-foreground *:mt-1">
            {reason && <p className={state === "error" ? "text-control-danger" : state === "needs_review" ? "text-notice" : undefined}>{reason}</p>}
            {/* Synced says it all. */}
            {last && state !== "synced" && state !== "syncing" && <p>Last synced {last}</p>}
            {folder.skipped.length > 0 && <p>{countFiles(folder.skipped.length)} left out. Sync settings has the list.</p>}
          </div>
          <SyncProgress folder={folder} side="top" className="relative mt-1.5" />
          {/* Every digit as wide as the next, so counting moves nothing. */}
          {progress && <p className="mt-0.5 text-right font-mono text-[11px] leading-4 text-muted-foreground">{progress}</p>}
        </div>
        <DropdownMenuSeparator className="mt-0" />
        {folder.stuck ? (
          <DropdownMenuItem onSelect={toSettings}><ActionIcon action="sync-review" line={TriangleAlert} className="size-4" /> Set up again</DropdownMenuItem>
        ) : state === "signed_out" ? (
          <DropdownMenuItem onSelect={() => { toSettings(); void useStore.getState().connectSync(folder.provider); }}><ActionIcon action="sync-connect" line={LogIn} className="size-4" /> Connect again</DropdownMenuItem>
        ) : state === "needs_review" ? (
          <DropdownMenuItem onSelect={toSettings}><ActionIcon action="sync-review" line={TriangleAlert} className="size-4" /> Review</DropdownMenuItem>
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
