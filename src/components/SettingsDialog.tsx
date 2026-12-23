import { useEffect, useRef, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SEGMENT_SLIDE_MS, Segmented } from "@/components/ui/segmented";
import { ThemeSwatch } from "@/components/ThemeSwatch";
import { useStore } from "@/store";
import { themes, type ThemeId, type ThemeMode } from "@/themes";
import type { NoteLabel } from "@/store/slices/settingsSlice";
import { AssistantSettings } from "@/components/assistant/AssistantSettings";
import { useAssistant } from "@/store/assistant";
import { AI_ENABLED } from "@/lib/features";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Row, Section } from "@/components/SettingsParts";
import { AppIconSetting } from "@/components/AppIconSetting";

export const openSettings = () => useStore.getState().setSettingsOpen(true);
export const openAISettings = () => {
  window.dispatchEvent(new Event("glade:settings-ai"));
  openSettings();
};

const MODES: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
];

const NOTE_LABELS: { id: NoteLabel; label: string }[] = [
  { id: "title", label: "Title" },
  { id: "filename", label: "File name" },
];

export function SettingsDialog() {
  const [section, setSection] = useState("general");
  useEffect(() => {
    const ai = () => { if (AI_ENABLED) setSection("ai"); };
    window.addEventListener("glade:settings-ai", ai);
    return () => window.removeEventListener("glade:settings-ai", ai);
  }, []);
  const open = useStore((s) => s.settingsOpen);
  const setOpen = useStore((s) => s.setSettingsOpen);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const resolvedMode = useStore((s) => s.resolvedMode);
  const layout = useAssistant((s) => s.layout);
  const setLayout = useAssistant((s) => s.setLayout);
  const noteLabel = useStore((s) => s.noteLabel);
  const setNoteLabel = useStore((s) => s.setNoteLabel);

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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent overlay="clear" className="w-[min(32rem,calc(100%-2rem))] max-w-none gap-0 p-0">
        <Tabs value={section} onValueChange={setSection} className="min-h-0 gap-0">
          <div className="border-b border-border/50 px-5 pt-4">
            <DialogTitle className="text-[15px] font-medium">Settings</DialogTitle>
            <DialogDescription className="sr-only">{AI_ENABLED ? "Appearance, note preferences and AI agents." : "Appearance and note preferences."}</DialogDescription>
            {/* One section needs no tabs. */}
            {AI_ENABLED ? (
              <TabsList variant="line" aria-label="Settings section" className="settings-tabs">
                <TabsTrigger value="general">General</TabsTrigger>
                <TabsTrigger value="ai">AI</TabsTrigger>
              </TabsList>
            ) : <div className="h-3" />}
          </div>
          <div className="h-[min(33rem,70vh)] overflow-y-auto px-5 pb-5">
            <TabsContent value="general">
              <Section heading="Appearance">
                <Row label="Theme">
                  <Select value={theme} onValueChange={(v) => setTheme(v as ThemeId)}>
                    <SelectTrigger size="sm" className="w-44" aria-label="Theme">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {themes.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          <ThemeSwatch theme={t.id} mode={resolvedMode} className="size-3.5" />
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>
                <Row label="Mode">
                  <Segmented
                    label="Mode"
                    value={shownMode}
                    onChange={pickMode}
                    options={MODES.map((m) => ({ id: m.id, label: <><m.icon className="size-3.5" />{m.label}</> }))}
                  />
                </Row>
                <AppIconSetting />
              </Section>
              {AI_ENABLED && <Section heading="Layout"><Row label="Panel positions"><Select value={layout} onValueChange={(value) => setLayout(value as "chat-right" | "chat-left")}><SelectTrigger size="sm" className="w-56" aria-label="Panel positions"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="chat-right">Sidebar left, chat right</SelectItem><SelectItem value="chat-left">Chat left, sidebar right</SelectItem></SelectContent></Select></Row></Section>}
              <Section heading="Notes">
                <Row label="Show notes by" hint="Names notes in the sidebar, tabs, breadcrumbs and Home.">
                  <Segmented label="Show notes by" value={noteLabel} onChange={setNoteLabel} options={NOTE_LABELS} />
                </Row>
              </Section>
            </TabsContent>
            {AI_ENABLED && <TabsContent value="ai"><AssistantSettings /></TabsContent>}
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
