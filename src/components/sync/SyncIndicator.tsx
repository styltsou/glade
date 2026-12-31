import { useEffect, useRef, useState } from "react";
import { CloudAlert, LogIn, RefreshCw, Settings2, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openSyncSettings } from "@/components/SettingsDialog";
import { ActionIcon, type Action } from "@/components/ActionIcon";
import { ProviderIcon } from "@/components/sync/ProviderIcon";
import { SyncStateIcon } from "@/components/sync/SyncStateIcon";
import { useSyncFolder } from "@/hooks/useSyncFolder";
import { useMinuteClock } from "@/lib/relativeTime";
import { RISE } from "@/lib/surfaces";
import { countFiles, lastSynced, needsUser, reviewText, syncProgress, syncStateLabel, syncSummary } from "@/lib/syncStatus";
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

  // Told from here, so that it is also told when the folder stops syncing under an open popover.
  const tell = useRef(onOpenChange);
  tell.current = onOpenChange;
  useEffect(() => {
    if (!open) return;
    tell.current?.(true);
    return () => tell.current?.(false);
  }, [open]);

  const { state } = folder;
  const progress = syncProgress(folder);
  const last = lastSynced(folder, now);
  const notes = state === "syncing" || state === "synced" ? []
    : state === "needs_review" ? [reviewText(folder, name)]
    : [folder.message, last && `Last synced ${last}.`];
  if (folder.skipped.length) notes.push(`${countFiles(folder.skipped.length)} left out. Sync settings has the list.`);
  const toSettings = () => {
    leaving.current = true;
    setOpen(false);
    openSyncSettings();
  };

  return (
    // Modal like the folder's menu beside it: a click elsewhere only closes it, so the peeked sidebar can stay until then.
    <Popover modal open={open} onOpenChange={setOpen}>
      <Tooltip>
        <PopoverTrigger asChild>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={summary}
              // Closing the popover gives the focus back, which is no reason to open the tooltip.
              onFocus={(event) => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault(); }}
              className="press relative flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-foreground/[0.11] aria-expanded:text-foreground"
            >
              <ProviderIcon provider={folder.provider} className="size-3.5" />
              <SyncStateIcon state={state} />
              {needsUser(state) && (
                <span aria-hidden className={cn("absolute top-1.5 right-1.5 size-1.5 rounded-full ring-2 ring-sidebar", state === "error" ? "bg-destructive" : "bg-amber-500")} />
              )}
            </button>
          </TooltipTrigger>
        </PopoverTrigger>
        <TooltipContent side="top" align="end">{summary}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="end"
        data-menu
        data-no-drag
        aria-label={`${name} sync`}
        style={RISE}
        collisionPadding={6}
        className="w-62 p-1"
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
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-3 text-[13px]">
            <span role="status" aria-live="polite">{syncStateLabel(state)}</span>
            {(state === "syncing" || state === "synced") && (
              <span className="truncate text-xs text-muted-foreground tabular-nums">{state === "syncing" ? progress : last}</span>
            )}
          </div>
          {notes.filter(Boolean).map((note) => <p key={note} className="mt-1 text-xs leading-[1.5] break-words text-muted-foreground">{note}</p>)}
        </div>
        <div className="-mx-1 mb-1 h-px bg-border/70" />
        {state === "signed_out" ? (
          <Item icon={LogIn} onClick={() => { toSettings(); void useStore.getState().connectSync(folder.provider); }}>Connect again</Item>
        ) : state === "needs_review" ? (
          <Item icon={CloudAlert} onClick={toSettings}>Review…</Item>
        ) : (
          <Item icon={RefreshCw} action="sync-now" disabled={state === "syncing"} onClick={() => void useStore.getState().syncNow()}>Sync now</Item>
        )}
        <Item icon={Settings2} action="sync-settings" onClick={toSettings}>Sync settings</Item>
      </PopoverContent>
    </Popover>
  );
}

/** Looks like a row of the menu beside it. */
function Item({ icon: Icon, action, ...props }: { icon: LucideIcon; action?: Action } & React.ComponentProps<"button">) {
  const { children, ...button } = props;
  return (
    <button
      type="button"
      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09] disabled:pointer-events-none disabled:opacity-50"
      {...button}
    >
      {action ? <ActionIcon action={action} line={Icon} className="size-4 shrink-0 text-muted-foreground" />
        : <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      {children}
    </button>
  );
}
