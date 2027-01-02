import { KindIcon } from "@/components/KindIcon";
import { ShortcutText } from "@/components/ui/kbd";
import { Tip } from "@/components/ui/tooltip";
import { bindingFor } from "@/lib/keybindings";
import { pageShownIn } from "@/lib/tabs";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";

/** The folder's graph and calendar: places to go, so they stay at the top while the lists below grow and fold. */
export function PageLinks() {
  const openGraph = useStore((s) => s.openGraph);
  const openCalendar = useStore((s) => s.openCalendar);
  return (
    // The first row is centered on the 40px toolbar beside it.
    <nav aria-label="Pages" className="flex shrink-0 flex-col gap-0.5 border-b border-border/60 px-2 pt-[3px] pb-2">
      <PageLink page="graph" label="Graph" command="open-graph" onOpen={openGraph} />
      <PageLink page="calendar" label="Calendar" command="open-calendar" onOpen={openCalendar} />
    </nav>
  );
}

function PageLink({ page, label, command, onOpen }: {
  page: "graph" | "calendar";
  label: string;
  command: "open-graph" | "open-calendar";
  onOpen: () => void;
}) {
  const shown = useStore((s) => pageShownIn(s.tabsState, page));
  const active = shown === "focused";
  return (
    <Tip label={<ShortcutText shortcut={bindingFor(command)!} />} side="right">
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={onOpen}
        // As the pinned rows below.
        className={cn(
          "flex w-full cursor-pointer items-center rounded-lg px-2.5 py-[7px] text-left text-sm transition-colors",
          active
            ? "bg-sidebar-accent font-[450] text-foreground"
            : "font-normal text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
          shown === "other" && "bg-sidebar-accent/35",
        )}
      >
        <KindIcon kind={page} className={cn("mr-1.5 size-3.5 shrink-0", active && "[stroke-width:2.25]")} richClassName="size-4" />
        {label}
      </button>
    </Tip>
  );
}
