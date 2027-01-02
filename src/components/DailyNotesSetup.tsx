import { useLayoutEffect, useState, type ReactNode } from "react";
import { DateFormatSelect } from "@/components/DateFormatSelect";
import { FolderPicker } from "@/components/FolderPicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_FORMAT, dailyPath, dailySettings, formatError, isSetUp, ownValues, pathError, suggestedSettings, templatePath, type DailySettings } from "@/lib/dailyNotes";
import { useStore } from "@/store";
import { readTemplate } from "@/store/slices/dailySlice";

const EMPTY: DailySettings = { folder: "", format: DEFAULT_FORMAT, template: "" };

/** Why there is no template to use, for a template that couldn't be read. */
export const noTemplate = (template: string) => `There is no note at ${templatePath(template)}`;

/**
 * Where this folder's daily notes go: asked once, by the first one to be made, and again when what is
 * set can't be used.
 */
export function DailyNotesSetup() {
  const setup = useStore((s) => s.dailySetup);
  const info = useStore((s) => s.daily);
  const close = useStore((s) => s.closeDailySetup);
  const [picked, setPicked] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof DailySettings | "save", string>>>({});
  const [busy, setBusy] = useState(false);

  // Before the dialog takes the focus.
  useLayoutEffect(() => {
    if (!setup || !info) return;
    const values = suggestedSettings(info);
    setPicked(values);
    setErrors({
      format: formatError(values.format) ?? undefined,
      template: setup.missingTemplate === null ? undefined : noTemplate(setup.missingTemplate),
    });
    // Only as it opens: what is typed stays when the settings are read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup]);

  const change = (key: keyof DailySettings, value: string) => {
    setPicked((now) => ({ ...now, [key]: value }));
    setErrors((now) => ({ ...now, [key]: undefined, save: undefined }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !setup || !info) return;
    // As it would be read back: trimmed, and the usual format for an empty one.
    const values = dailySettings({ ...info, own: picked });
    const wrong = {
      folder: pathError(picked.folder) ?? undefined,
      format: formatError(values.format) ?? undefined,
      template: pathError(picked.template) ?? undefined,
    };
    setBusy(true);
    try {
      if (!wrong.template) await readTemplate(values.template).catch(() => (wrong.template = noTemplate(values.template)));
      setErrors(wrong);
      if (Object.values(wrong).some(Boolean)) return;
      await useStore.getState().saveDaily(ownValues(info, values));
    } catch (e) {
      setErrors({ save: String(e) });
      return;
    } finally {
      setBusy(false);
    }
    close();
    void useStore.getState().openDaily(setup.day, setup.mode);
  };

  const path = setup && info && !pathError(picked.folder) ? dailyPath(dailySettings({ ...info, own: picked }), setup.day) : null;

  return (
    <Dialog open={!!setup} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        className="max-w-md"
        onOpenAutoFocus={(event) => {
          // Enter takes what is suggested, or there is something to put right first.
          event.preventDefault();
          document.getElementById(errors.format ? "daily-format" : errors.template ? "daily-template" : "daily-create")?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // The new note takes the keyboard, and may have it already.
          if (document.activeElement && document.activeElement !== document.body) event.preventDefault();
        }}
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <DialogTitle className="text-lg font-semibold">Daily notes</DialogTitle>
            <DialogDescription className="text-[13px] leading-relaxed">
              {info && isSetUp(info) && (errors.format || errors.template)
                ? "These settings need a change before the note can be made."
                : "One note for each day, named after its date. You can change this in Settings → Notes."}
            </DialogDescription>
          </div>
          <Field id="daily-folder" label="Folder" error={errors.folder}>
            {(props) => <FolderPicker {...props} className="w-full" value={picked.folder} onPick={(v) => change("folder", v)} />}
          </Field>
          <Field id="daily-format" label="Date format" error={errors.format}>
            {(props) => setup && <DateFormatSelect {...props} className="w-full" day={setup.day} value={picked.format} onChange={(v) => change("format", v)} />}
          </Field>
          <Field id="daily-template" label="Template" error={errors.template}>
            {(props) => (
              <Input
                {...props}
                value={picked.template}
                placeholder="None, or a note such as templates/day"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => change("template", event.target.value)}
              />
            )}
          </Field>
          <p className="min-h-5 text-[13px] break-words text-muted-foreground" aria-live="polite">
            {errors.save
              ? <span role="alert" className="text-destructive">{errors.save}</span>
              : path && <>Makes <span className="text-foreground">{path}</span></>}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>Cancel</Button>
            <Button id="daily-create" type="submit" disabled={busy}>Create note</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ControlProps {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby"?: string;
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: (props: ControlProps) => ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children({ id, "aria-invalid": !!error, "aria-describedby": error ? `${id}-error` : undefined })}
      {error && <p id={`${id}-error`} role="alert" className="text-xs break-words text-destructive">{error}</p>}
    </div>
  );
}
