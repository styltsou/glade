import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { DateFormatSelect } from "@/components/DateFormatSelect";
import { FolderPicker } from "@/components/FolderPicker";
import { Row, Section } from "@/components/SettingsParts";
import { noTemplate } from "@/components/DailyNotesSetup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { dayOf } from "@/lib/calendarDates";
import { dailyNotes, dailyPath, dailySettings, formatError, isSetUp, ownValues, pathError, suggestedSettings, type DailySettings } from "@/lib/dailyNotes";
import { baseName } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { readTemplate } from "@/store/slices/dailySlice";

type Key = keyof DailySettings;
const NONE = { folder: null, format: null, template: null };

/** The open folder's own settings, unlike the rest of this page. */
export function DailyNotesSettings() {
  const root = useStore((s) => (s.target?.kind === "folder" ? s.target.path : null));
  const info = useStore((s) => s.daily);
  const entries = useStore((s) => s.entries);
  const loadDaily = useStore((s) => s.loadDaily);
  useEffect(() => void loadDaily(), [loadDaily, root]);
  if (!root || !info) return null;

  const values = suggestedSettings(info);
  const save = useStore.getState().saveDaily;
  /** What the value would be without Glade's own. */
  const inherited = (key: Key) => dailySettings({ ...info, own: { ...info.own, [key]: null } })[key];
  /** What Reset goes back to: Obsidian's value, or else the default Glade suggests, which for the folder isn't the root. */
  const original = (key: Key) =>
    info.obsidian[key] !== null ? inherited(key) : suggestedSettings({ ...info, own: NONE, obsidian: NONE })[key];
  const count = dailyNotes(entries, values).length;
  const today = dayOf(new Date());
  const path = dailyPath(values, today);

  /** Rejects with what to show. */
  const change = async (key: Key, typed: string) => {
    const next = dailySettings({ ...info, own: { ...values, [key]: typed } });
    const wrong = key === "format" ? formatError(next.format) : pathError(typed);
    if (wrong) throw wrong;
    if (key === "template") await readTemplate(next.template).catch(() => { throw noTemplate(next.template); });
    await save(ownValues(info, next));
  };
  const field = (key: Key) => ({
    value: values[key],
    fromObsidian: info.own[key] === null && info.obsidian[key] !== null,
    onSave: (typed: string) => change(key, typed),
    // Glade's own value is only left out when that gives the same.
    onReset: values[key] !== original(key) ? () => save({ ...info.own, [key]: inherited(key) === original(key) ? null : original(key) }) : undefined,
  });

  return (
    <Section
      heading={`Daily notes in “${baseName(root)}”`}
      description={isSetUp(info)
        ? `${count === 0 ? "No note is a daily note" : count === 1 ? "1 note is a daily note" : `${count} notes are daily notes`} with these settings. Changing them never moves or renames a file.`
        : "One note for each day, named after its date. Glade asks for these when you first open today's note."}
    >
      <Setting key={`folder ${root}`} label="Folder" {...field("folder")}>
        {(props, save) => <FolderPicker {...props} className={cn(CONTROL, "h-8")} value={values.folder} onPick={save} />}
      </Setting>
      <Setting key={`format ${root}`} label="Date format" hint={path && `Today's note is ${path}`} problem={formatError(values.format)} {...field("format")}>
        {(props, save) => <DateFormatSelect {...props} size="sm" className={CONTROL} day={today} value={values.format} onChange={save} />}
      </Setting>
      {isSetUp(info) && values.folder && (
        <Row label="Show in sidebar" hint={`Off hides the whole “${values.folder}” folder there. Search and the calendar still find what is in it.`}>
          <Switch aria-label="Show in sidebar" checked={!info.hidden} onCheckedChange={(shown) => void useStore.getState().setDailyHidden(!shown).catch((e) => toast.error("Couldn't change the sidebar", { description: String(e) }))} />
        </Row>
      )}
      <Setting key={`template ${root}`} label="Template" hint="A note to copy, with {{date}}, {{time}} and {{title}} filled in." {...field("template")}>
        {(props, save, touched) => <TextValue {...props} value={values.template} placeholder="None" onSave={save} onType={touched} />}
      </Setting>
    </Section>
  );
}

/** As wide as each other, under one another. */
const CONTROL = "w-52";

interface ControlProps {
  "aria-label": string;
  "aria-invalid": boolean;
}

/** One of them, with where it comes from, a way back to that, and what went wrong with a change. */
function Setting({ label, value, hint, problem, fromObsidian, onSave, onReset, children }: {
  label: string;
  value: string;
  hint?: ReactNode;
  /** What is wrong with the value it has. */
  problem?: string | null;
  fromObsidian: boolean;
  onSave: (value: string) => Promise<void>;
  onReset?: () => Promise<void>;
  children: (props: ControlProps, save: (value: string) => void, touched: () => void) => ReactNode;
}) {
  const [failed, setFailed] = useState("");
  useEffect(() => setFailed(""), [value]);
  const run = async (work: () => Promise<void>) => {
    setFailed("");
    try {
      await work();
    } catch (cause) {
      setFailed(String(cause));
    }
  };
  const error = failed || problem;

  return (
    <Row
      label={label}
      hint={error ? <span role="alert" className="break-words text-destructive">{error}</span> : <>
        {hint}{fromObsidian && <span className="block">Set in Obsidian.</span>}
      </>}
    >
      <div className="flex items-center gap-2">
        {onReset && <Button variant="ghost" size="sm" aria-label={`Reset ${label.toLowerCase()}`} onClick={() => void run(onReset)}>Reset</Button>}
        {children({ "aria-label": label, "aria-invalid": !!error }, (next) => void run(() => onSave(next)), () => setFailed(""))}
      </div>
    </Row>
  );
}

/** Saved when it is left or Enter is pressed. */
function TextValue({ value, onSave, onType, ...input }: ControlProps & { value: string; placeholder: string; onSave: (value: string) => void; onType: () => void }) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const commit = () => {
    if (typed.trim() === value) setTyped(value);
    else onSave(typed);
  };
  return (
    <Input
      {...input}
      className={cn(CONTROL, "h-8")}
      value={typed}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => { setTyped(event.target.value); onType(); }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
