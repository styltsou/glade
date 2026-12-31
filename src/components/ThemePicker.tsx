import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useStore } from "@/store";
import { applyToDOM, resolveMode } from "@/store/slices/themeSlice";
import { effectiveMode, themes, type ThemeId } from "@/themes";
import { cn } from "@/lib/utils";

/** "rose" finds "Rosé Pine". */
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The colours the whole app shows, without saving them. */
const show = (theme: ThemeId) => applyToDOM(theme, resolveMode(useStore.getState().mode));

/**
 * The theme, picked from a searchable list. The highlighted theme shows on the whole app as the
 * pointer or the arrow keys move; a click or Enter keeps it, and closing the list any other way
 * brings back the saved one.
 */
export function ThemePicker() {
  const theme = useStore((s) => s.theme);
  const mode = useStore((s) => s.resolvedMode);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string>(theme);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = themes.filter((t) => plain(t.label).includes(plain(query.trim())));

  // However the list closes, the app ends on the saved theme (by then the picked one).
  useEffect(() => {
    if (!open) return;
    return () => show(useStore.getState().theme);
  }, [open]);

  // Open on the current theme. A frame late: until the popup is placed, the list has no height to scroll in.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      const row = list?.querySelector('[aria-selected="true"]');
      if (!list || !row) return;
      const at = row.getBoundingClientRect();
      list.scrollTop += at.top - list.getBoundingClientRect().top - (list.clientHeight - at.height) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const highlight = (id: string) => {
    // The list fades out for a moment after closing: the pointer crossing it must not preview.
    if (!open || !id) return;
    setActive(id);
    show(id as ThemeId);
  };

  const search = (next: string) => {
    setQuery(next);
    const q = plain(next.trim());
    listRef.current?.scrollTo?.({ top: 0 });
    // Nothing typed is no pick: back to the saved theme.
    highlight(q ? themes.find((t) => plain(t.label).includes(q))?.id ?? theme : theme);
  };

  return (
    // Modal, or the Settings window around it would swallow the wheel over the list.
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setQuery("");
          setActive(theme);
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Theme: ${themes.find((t) => t.id === theme)?.label}. Change`}
          className="flex h-8 w-56 items-center gap-2.5 rounded-md border border-input bg-control px-2.5 text-sm shadow-xs outline-none hover:bg-control-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-control-active data-[state=open]:bg-control-active"
        >
          <ThemeStrip theme={theme} mode={mode} />
          <span className="min-w-0 flex-1 truncate text-left">{themes.find((t) => t.id === theme)?.label}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      {/* Solid, not glass like the menus: what is behind would tint the previews. */}
      <PopoverContent align="end" className="w-64 overflow-hidden p-0">
        <Command label="Themes" className="[&_[data-slot=command-input-wrapper]]:border-border!" shouldFilter={false} value={active} onValueChange={highlight}>
          <CommandInput value={query} onValueChange={search} placeholder="Search themes" />
          <CommandList ref={listRef} className="h-auto max-h-[min(21rem,calc(var(--radix-popover-content-available-height)-3rem))] scroll-py-1">
            {shown.length ? (
              <CommandGroup>
                {shown.map((t) => (
                  <CommandItem
                    key={t.id}
                    value={t.id}
                    onSelect={() => {
                      useStore.getState().setTheme(t.id);
                      setOpen(false);
                    }}
                    className="h-8 gap-2.5"
                  >
                    <ThemeStrip theme={t.id} mode={mode} />
                    <span className="min-w-0 flex-1 truncate">{t.label}</span>
                    {t.id === theme && <Check aria-label="Current theme" className="size-3.5" />}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : <p className="py-6 text-center text-[13px] text-muted-foreground">No themes found.</p>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A theme at a glance, in its own colours: sidebar, page, then its accent and a code colour. */
function ThemeStrip({ theme, mode, className }: { theme: ThemeId; mode: "light" | "dark"; className?: string }) {
  return (
    <span
      data-theme={theme}
      data-mode={effectiveMode(theme, mode)}
      aria-hidden
      className={cn("flex h-3.5 w-16 shrink-0 overflow-hidden rounded-[4px] border border-foreground/15", className)}
    >
      <span className="w-3.5 bg-sidebar" />
      <span className="flex-1 bg-background" />
      <span className="w-1.5 bg-primary" />
      <span className="w-1.5 bg-[hsl(var(--syntax-string))]" />
    </span>
  );
}
