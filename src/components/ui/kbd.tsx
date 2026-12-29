import * as React from "react";
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, CornerDownLeftIcon, type LucideIcon } from "lucide-react";
import { isMac, shortcutKeys, type Shortcut } from "@/lib/keybindings";
import { cn } from "@/lib/utils";

/** Keys drawn as an icon: the fonts' own arrows look thin and small next to letters. */
const KEY_ICONS: Record<string, [icon: LucideIcon, label: string]> = {
  "←": [ArrowLeftIcon, "Left arrow"],
  "→": [ArrowRightIcon, "Right arrow"],
  "↑": [ArrowUpIcon, "Up arrow"],
  "↓": [ArrowDownIcon, "Down arrow"],
  "↵": [CornerDownLeftIcon, "Enter"],
};

function KeyName({ name, className }: { name: string; className?: string }) {
  const [Icon, label] = KEY_ICONS[name] ?? [];
  return Icon ? <Icon role="img" aria-label={label} className={className} /> : <>{name}</>;
}

/** A single key cap. */
export function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-border/70 bg-muted/60 px-1.5 font-sans text-[11px] leading-none font-medium text-muted-foreground [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  );
}

/** Key caps for a shortcut, side by side. */
export function KbdGroup({ keys, className }: { keys: string[]; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      {keys.map((key, i) => (
        <Kbd key={i}><KeyName name={key} /></Kbd>
      ))}
    </span>
  );
}

/** A shortcut on one line without key caps, for menus and tooltips: `formatShortcut`, with icons for arrows and Enter. */
export function ShortcutText({ shortcut }: { shortcut: Shortcut }) {
  return (
    <span className="whitespace-nowrap">
      {shortcutKeys(shortcut).map((key, i) => (
        <React.Fragment key={i}>
          {i > 0 && !isMac() && "+"}
          {/* Lowered from the baseline so its line runs on from the bar of the "+" before it. */}
          <KeyName name={key} className="inline-block size-[0.95em] align-[-0.17em]" />
        </React.Fragment>
      ))}
    </span>
  );
}
