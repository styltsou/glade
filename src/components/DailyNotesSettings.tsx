import { useEffect, useState, type ReactNode } from "react";
import { Row, Section } from "@/components/SettingsParts";
import { noTemplate } from "@/components/DailyNotesSetup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dayOf } from "@/lib/calendarDates";
import { DEFAULT_FORMAT, dailyNotes, dailyPath, dailySettings, formatError, isSetUp, ownValues, pathError, suggestedSettings, type DailySettings } from "@/lib/dailyNotes";
import { baseName } from "@/lib/paths";
import { useStore } from "@/store";
import { readTemplate } from "@/store/slices/dailySlice";

type Key = keyof DailySettings;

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
  const count = dailyNotes(entries, values).length;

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
    onReset: info.own[key] !== null && inherited(key) !== values[key] ? () => save({ ...info.own, [key]: null }) : undefined,
  });

  return (
    <Section
      heading={`Daily notes in “${baseName(root)}”`}
      description={isSetUp(info)
        ? `${count === 0 ? "No note is a daily note" : count === 1 ? "1 note is a daily note" : `${count} notes are daily notes`} with these settings. Changing them never moves or renames a file.`
        : "One note for each day, named after its date. Glade asks for these when you first open today's note."}
    >
      <Field key={`folder ${root}`} label="Folder" placeholder="The root folder" {...field("folder")} />
      <Field
        key={`format ${root}`}
        label="Date format"
        placeholder={DEFAULT_FORMAT}
        hint={(typed) => {
          const path = dailyPath(dailySettings({ ...info, own: { ...values, format: typed } }), dayOf(new Date()));
          return path && `Today's note is ${path}`;
        }}
        {...field("format")}
      />
      <Field key={`template ${root}`} label="Template" placeholder="None" hint={() => "A note to copy, with {{date}}, {{time}} and {{title}} filled in."} {...field("template")} />
    </Section>
  );
}

/** Saved when it is left or Enter is pressed. */
function Field({ label, value, placeholder, fromObsidian, hint, onSave, onReset }: {
  label: string;
  value: string;
  placeholder: string;
  fromObsidian: boolean;
  hint?: (typed: string) => ReactNode;
  onSave: (typed: string) => Promise<void>;
  onReset?: () => Promise<void>;
}) {
  const [typed, setTyped] = useState(value);
  const [error, setError] = useState("");
  useEffect(() => {
    setTyped(value);
    setError("");
  }, [value]);

  const run = async (work: () => Promise<void>) => {
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(String(cause));
    }
  };
  const commit = () => {
    if (typed.trim() === value) return setTyped(value);
    void run(() => onSave(typed));
  };

  return (
    <Row
      label={label}
      hint={error ? <span role="alert" className="break-words text-destructive">{error}</span> : <>
        {hint?.(typed)}{fromObsidian && <span className="block">Set in Obsidian.</span>}
      </>}
    >
      <div className="flex items-center gap-2">
        {onReset && <Button variant="ghost" size="sm" aria-label={`Reset ${label.toLowerCase()}`} onClick={() => void run(onReset)}>Reset</Button>}
        <Input
          aria-label={label}
          aria-invalid={!!error}
          className="h-8 w-52"
          value={typed}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => { setTyped(event.target.value); setError(""); }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
          }}
        />
      </div>
    </Row>
  );
}
