import { useEffect, useRef, useState } from "react";
import { LogIn, Pause, Play, RefreshCw, Settings2, TriangleAlert, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openSyncSettings } from "@/components/SettingsDialog";
import { ActionIcon, type Action } from "@/components/ActionIcon";
import { EASE_SOFT, inWholePixels, Reveal, Swap } from "@/components/sync/Morph";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncBadge } from "@/components/sync/SyncBadge";
import { SyncPill } from "@/components/sync/SyncPill";
import { SyncProgress } from "@/components/sync/SyncProgress";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { useMinuteClock } from "@/lib/relativeTime";
import { RISE } from "@/lib/surfaces";
import { countFiles, lastSynced, reviewReason, syncNote, syncByHand, syncProgress, syncSummary } from "@/lib/syncStatus";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import type { SyncFolder } from "@/types";

interface Props {
  onOpenChange?: (open: boolean) => void;
}

/** An action's icon and label, laid out as its menu item would. */
const ACTION = "inline-flex items-center gap-2";

/** How long it takes to come and go, in seconds. Short, as the folder's name beside it gives up the room for it. */
const COME_AND_GO = 0.12;

/** Where the open folder syncs and how that stands, beside its name. Nothing for a folder that doesn't sync. */
export function SyncIndicator(props: Props) {
  const folder = useSyncFolder();
  return <AnimatePresence initial={false}>{folder && <Indicator key="sync" folder={folder} {...props} />}</AnimatePresence>;
}

function Indicator({ folder, onOpenChange }: Props & { folder: SyncFolder }) {
  const name = useStore((s) => s.sync?.providers.find((p) => p.id === folder.provider)?.name ?? "Sync");
  const now = useMinuteClock();
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const [wanted, setOpen] = useState(false);
  // On its way out it is only a picture, and its menu is closed for good.
  const open = wanted && present;
  useEffect(() => { if (!present) setOpen(false); }, [present]);
  const away = { opacity: 0, overflow: "clip", ...(!reduce && { width: 0, scale: 0.95 }) };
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
  const goesOn = !folder.stuck && state !== "signed_out" && state !== "needs_review";
  const byHand = syncByHand(state);
  const todo: { key: string; label: string; icon: Action; line: LucideIcon; act: (event: Event) => void } | null =
    folder.stuck ? { key: "again", label: "Set up again", icon: "sync-review", line: TriangleAlert, act: toSettings }
    : state === "signed_out" ? { key: "connect", label: "Connect again", icon: "sync-connect", line: LogIn, act: () => { toSettings(); void useStore.getState().connectSync(folder.provider); } }
    : state === "needs_review" ? { key: "review", label: "Review", icon: "sync-review", line: TriangleAlert, act: toSettings }
    // It syncs by itself, so only a sync that failed has something to do by hand.
    : byHand ? { key: "hand", label: byHand, icon: "sync-now", line: RefreshCw, act: stay(useStore.getState().syncNow) }
    : null;

  return (
    // The button stays at the right end while the room for it opens beside the folder's name.
    <motion.div
      {...(!present && { inert: "" })}
      className="flex shrink-0 origin-right justify-end"
      initial={away}
      animate={{ opacity: 1, width: "auto", scale: 1, transitionEnd: { overflow: "visible" } }}
      exit={away}
      transition={{ duration: COME_AND_GO, ease: EASE_SOFT }}
      onUpdate={inWholePixels}
    >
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
                className="press ml-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/[0.09] focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-foreground/[0.09] aria-expanded:text-foreground"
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
              <Swap id={folder.provider} inner="inline-flex items-center gap-2">
                <ProviderIcon provider={folder.provider} /> {name}
              </Swap>
              <SyncPill state={state} />
            </div>
            {/* In line with the name. */}
            <div className="pl-6 text-xs leading-[1.5] break-words text-muted-foreground">
              <AnimatePresence initial={false}>
                {reason && <Reveal key={`reason ${state}`}><p className={cn("pt-1", state === "error" ? "text-control-danger" : state === "needs_review" && "text-notice")}>{reason}</p></Reveal>}
                {/* Synced says it all. */}
                {last && state !== "synced" && state !== "syncing" && <Reveal key="last"><p className="pt-1">Last synced {last}</p></Reveal>}
                {folder.skipped.length > 0 && <Reveal key="skipped"><p className="pt-1">{countFiles(folder.skipped.length)} left out. Sync settings has the list.</p></Reveal>}
              </AnimatePresence>
            </div>
            <AnimatePresence initial={false}>
              {progress && (
                <Reveal key="progress">
                  <div className="pt-1.5"><SyncProgress folder={folder} side="top" className="relative" /></div>
                  {/* Every digit as wide as the next, so counting moves nothing. */}
                  <p className="pt-0.5 text-right text-xs leading-4 text-muted-foreground tabular-nums">{progress}</p>
                </Reveal>
              )}
            </AnimatePresence>
          </div>
          <DropdownMenuSeparator className="mt-0" />
          <AnimatePresence initial={false}>
            {todo && (
              <Reveal key={todo.key}>
                <DropdownMenuItem onSelect={todo.act}>
                  <Swap id={todo.label} inner={ACTION}><ActionIcon action={todo.icon} line={todo.line} className="size-4" /> {todo.label}</Swap>
                </DropdownMenuItem>
              </Reveal>
            )}
            {goesOn && (
              <Reveal key="pause">
                <DropdownMenuItem onSelect={stay(() => useStore.getState().pauseSync(!paused))}>
                  <Swap id={paused ? "resume" : "pause"} inner={ACTION}>
                    <ActionIcon action={paused ? "sync-resume" : "sync-pause"} line={paused ? Play : Pause} className="size-4" /> {paused ? "Resume" : "Pause"} syncing
                  </Swap>
                </DropdownMenuItem>
              </Reveal>
            )}
          </AnimatePresence>
          <DropdownMenuItem onSelect={toSettings}><ActionIcon action="sync-settings" line={Settings2} className="size-4" /> Sync settings</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </motion.div>
  );
}
