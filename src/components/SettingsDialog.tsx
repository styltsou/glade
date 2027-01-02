import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Cloud, FileText, Monitor, Moon, Palette, Sparkles, Sun, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SEGMENT_SLIDE_MS, Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { ThemePicker } from "@/components/ThemePicker";
import { useStore } from "@/store";
import type { ThemeMode } from "@/themes";
import type { IconStyle, NoteLabel } from "@/store/slices/settingsSlice";
import { AssistantSettings } from "@/components/assistant/AssistantSettings";
import { SyncSettings } from "@/components/sync/SyncSettings";
import { useAssistant } from "@/store/assistant";
import { AI_ENABLED } from "@/lib/features";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ActionIcon, type Action } from "@/components/ActionIcon";
import { Row, Section } from "@/components/SettingsParts";
import { AppIconSetting } from "@/components/AppIconSetting";
import { useWeekStart } from "@/components/calendar/useToday";
import type { WeekStart } from "@/lib/calendarDates";
import { CalendarNotesSettings, DailyNotesSettings } from "@/components/DailyNotesSettings";

export const openSettings = () => useStore.getState().setSettingsOpen(true);
type SectionId = "appearance" | "notes" | "sync" | "ai";
const SHOW_SECTION = "glade:settings-section";
const openSection = (id: SectionId) => {
  window.dispatchEvent(new CustomEvent<SectionId>(SHOW_SECTION, { detail: id }));
  openSettings();
};
export const openAISettings = () => openSection("ai");
export const openSyncSettings = () => openSection("sync");

const SECTIONS: { id: SectionId; label: string; icon: typeof Sun; rich: Action }[] = [
  { id: "appearance", label: "Appearance", icon: Palette, rich: "change-theme" },
  { id: "notes", label: "Notes", icon: FileText, rich: "open-file" },
  { id: "sync", label: "Sync", icon: Cloud, rich: "sync-settings" },
  { id: "ai", label: "AI", icon: Sparkles, rich: "toggle-assistant" },
];

const MODES: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
];

const NOTE_LABELS: { id: NoteLabel; label: string }[] = [
  { id: "title", label: "Title" },
  { id: "filename", label: "File name" },
];

const WEEK_STARTS: { id: WeekStart; label: string }[] = [
  { id: "monday", label: "Monday" },
  { id: "sunday", label: "Sunday" },
];

const STYLES: { id: IconStyle; label: string }[] = [
  { id: "rich", label: "Rich" },
  { id: "minimal", label: "Minimal" },
];

/** The saved layout is named after the chat's side. */
const SIDEBAR_SIDES: { id: "chat-right" | "chat-left"; label: string }[] = [
  { id: "chat-right", label: "Left" },
  { id: "chat-left", label: "Right" },
];

export function SettingsDialog() {
  const [picked, setSection] = useState<SectionId>("appearance");
  useEffect(() => {
    // Before the dialog opens, or its focus goes to the section shown last, and that one comes back with the window's focus.
    const show = (event: Event) => flushSync(() => setSection((event as CustomEvent<SectionId>).detail));
    window.addEventListener(SHOW_SECTION, show);
    return () => window.removeEventListener(SHOW_SECTION, show);
  }, []);
  const canSync = useStore((s) => s.sync !== null);
  const open = useStore((s) => s.settingsOpen);
  const setOpen = useStore((s) => s.setSettingsOpen);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const layout = useAssistant((s) => s.layout);
  const setLayout = useAssistant((s) => s.setLayout);
  const noteLabel = useStore((s) => s.noteLabel);
  const setNoteLabel = useStore((s) => s.setNoteLabel);
  const weekStart = useWeekStart();
  const setWeekStart = useStore((s) => s.setWeekStart);
  const showPdfs = useStore((s) => s.showPdfs);
  const setShowPdfs = useStore((s) => s.setShowPdfs);
  const iconStyle = useStore((s) => s.iconStyle);
  const setIconStyle = useStore((s) => s.setIconStyle);

  // Recolouring the whole app takes long enough to swallow the thumb's slide,
  // so the switch shows the pick at once and the mode follows once it lands.
  const [shownMode, setShownMode] = useState(mode);
  const modeTimer = useRef<number>();
  useEffect(() => setShownMode(mode), [mode]);
  useEffect(() => () => window.clearTimeout(modeTimer.current), []);
  const pickMode = (next: ThemeMode) => {
    setShownMode(next);
    window.clearTimeout(modeTimer.current);
    modeTimer.current = window.setTimeout(() => setMode(next), SEGMENT_SLIDE_MS);
  };

  const sections = SECTIONS.filter((s) => (s.id === "ai" ? AI_ENABLED : s.id === "sync" ? canSync : true));
  const section = sections.some((s) => s.id === picked) ? picked : "appearance";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        overlay="dim"
        placement="center"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          // The sections take the keys first, not the close button above them.
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
        }}
        className="flex h-[min(40rem,calc(100vh-var(--titlebar-height)-2rem))] w-[min(54rem,calc(100%-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0"
      >
        <DialogDescription className="sr-only">Appearance, note preferences and other settings.</DialogDescription>
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border/60 pr-2.5 pl-5">
          <DialogTitle className="text-[14px]">Settings</DialogTitle>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close" className="text-muted-foreground hover:text-foreground"><X /></Button>
          </DialogClose>
        </header>
        <Tabs.Root orientation="vertical" value={section} onValueChange={(next) => setSection(next as SectionId)} className="flex min-h-0 flex-1">
            <Tabs.List aria-label="Settings sections" className="flex w-48 shrink-0 flex-col gap-0.5 border-r border-border/60 bg-sidebar p-2.5 text-sidebar-foreground">
              {sections.map(({ id, label, icon, rich }) => (
                <Tabs.Trigger
                  key={id}
                  value={id}
                  className="flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-muted-foreground outline-none hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=active]:bg-foreground/[0.08] data-[state=active]:font-medium data-[state=active]:text-foreground"
                >
                  <ActionIcon action={rich} line={icon} className="size-4 shrink-0" />
                  {label}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          {sections.map(({ id }) => (
            <Tabs.Content key={id} value={id} className="min-w-0 flex-1 outline-none data-[state=inactive]:hidden">
              {/* The scrollbar floats in the right padding: the space is the same on both sides, and nothing moves when it comes and goes. */}
              <ScrollArea type="auto" className="h-full" viewportClassName="overscroll-contain">
                <div className="flex flex-col gap-8 px-6 py-4">
                  {id === "appearance" && <>
                    <Section heading="Colors">
                      <Row label="Mode">
                        <Segmented
                          label="Mode"
                          value={shownMode}
                          onChange={pickMode}
                          options={MODES.map((m) => ({ id: m.id, label: <><m.icon className="size-3.5" />{m.label}</> }))}
                        />
                      </Row>
                      <Row label="Theme"><ThemePicker /></Row>
                    </Section>
                    <Section heading="Look">
                      <Row label="Style" hint="Icons, buttons, checkboxes, and the graph.">
                        <Segmented
                          label="Style"
                          value={iconStyle}
                          onChange={setIconStyle}
                          options={STYLES}
                        />
                      </Row>
                      <AppIconSetting />
                    </Section>
                    {AI_ENABLED && <Section heading="Window">
                      <Row label="Sidebar position" hint="The chat takes the other side.">
                        <Segmented label="Sidebar position" value={layout} onChange={setLayout} options={SIDEBAR_SIDES} />
                      </Row>
                    </Section>}
                  </>}
                  {id === "notes" && <>
                    <Section heading="Names">
                      <Row label="Show notes by" hint="Names notes in the sidebar, tabs, breadcrumbs and Home.">
                        <Segmented label="Show notes by" value={noteLabel} onChange={setNoteLabel} options={NOTE_LABELS} />
                      </Row>
                    </Section>
                    <Section heading="Files">
                      <Row label="Show PDFs" hint="Lists PDFs in the sidebar, folder overviews, search and recent files. Links to them open either way.">
                        <Switch aria-label="Show PDFs" checked={showPdfs} onCheckedChange={setShowPdfs} />
                      </Row>
                    </Section>
                    <Section heading="Calendar">
                      <Row label="Week starts on">
                        <Segmented label="Week starts on" value={weekStart} onChange={setWeekStart} options={WEEK_STARTS} />
                      </Row>
                    </Section>
                    <CalendarNotesSettings />
                    <DailyNotesSettings />
                  </>}
                  {id === "sync" && <SyncSettings />}
                  {id === "ai" && <AssistantSettings />}
                </div>
              </ScrollArea>
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </DialogContent>
    </Dialog>
  );
}
