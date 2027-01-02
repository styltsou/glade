import { useRef, useState } from "react";
import { FolderList } from "@/components/FolderPicker";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { dayOf, longDayLabel } from "@/lib/calendarDates";
import { useStore } from "@/store";

/** Where a new note on a day goes, when the calendar is set to ask. Enter takes the folder that is set. */
export function NoteOnDialog() {
  const asking = useStore((s) => s.noteOnAsking);
  const close = useStore((s) => s.closeNoteOnAsking);
  const folder = useStore((s) => s.daily?.calendar?.folder ?? "");
  const [parent, setParent] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // Its text stays while it goes away.
  const last = useRef(asking);
  if (asking) last.current = asking;

  const done = () => {
    setParent(null);
    close();
  };
  return (
    <Dialog open={!!asking} onOpenChange={(open) => { if (!open) done(); }}>
      <DialogContent
        className="max-w-md gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          if (parent === null) return;
          // One step back, as in the picker.
          event.preventDefault();
          setParent(null);
          search.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // The new note takes the keyboard, and may have it already.
          if (document.activeElement && document.activeElement !== document.body) event.preventDefault();
        }}
      >
        <div className="flex flex-col gap-1 px-4 pt-4 pb-3">
          <DialogTitle className="text-base font-semibold">New note on {last.current && longDayLabel(last.current.day, dayOf(new Date()).year)}</DialogTitle>
          <DialogDescription className="text-[13px]">Choose the folder it goes in.</DialogDescription>
        </div>
        <FolderList
          value={folder}
          parent={parent}
          search={search}
          onParent={setParent}
          onPick={(path) => {
            if (!asking) return;
            done();
            void useStore.getState().newNoteOn(asking.day, asking.mode, path);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
