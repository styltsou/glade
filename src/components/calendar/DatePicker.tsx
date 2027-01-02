import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { addMonths, isoDay, isWritableDay, monthLabel, readDate, sameDay, type Day } from "@/lib/calendarDates";
import { cn } from "@/lib/utils";
import { dayCell, MonthGrid } from "./MonthGrid";
import { useToday, useWeekStart } from "./useToday";

export const DATE_HINT = "Use a date such as 2027-01-05";

/** The quiet square buttons around a month. */
export const monthButton = "press flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50";

/** As much of `2027-01-05` as is typed: a year, then a month, then a day. */
const PARTLY = /^(\d{4})(?:-(\d{1,2})?(?:-(\d{1,2})?)?)?$/;

/** Where typed text leads from `from`, and the day it names, if it gets that far. */
function lookUp(text: string, from: Day): { to: Day; day: Day | null } | null {
  const whole = readDate(text)?.day;
  if (whole) return { to: whole, day: whole };
  const found = PARTLY.exec(text.trim());
  if (!found) return null;
  const [year, month, date] = [Number(found[1]), Number(found[2] ?? 0), Number(found[3] ?? 0)];
  const known = month >= 1 && month <= 12;
  const to = addMonths(from, (year - from.year) * 12 + (known ? month - from.month : 0));
  const day = known && date ? readDate(isoDay({ year, month, day: date }))?.day ?? null : null;
  return { to: day ?? to, day };
}

/** A month to pick a day from, and with `field` a place to type where to look. Opens with the keyboard on the day it has. */
export function DatePicker({ value, field, onPick }: { value: Day | null; field?: boolean; onPick: (day: Day) => void }) {
  const today = useToday();
  const weekStart = useWeekStart();
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(value ?? today);
  const [typed, setTyped] = useState(value ? isoDay(value) : "");
  /** The day that is typed: marked, and only picked by choosing it. */
  const [named, setNamed] = useState<string | null>(null);

  useLayoutEffect(() => {
    dayCell(box.current, isoDay(value ?? today))?.focus();
    // Only as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const move = (day: Day) => {
    if (!isWritableDay(day)) return;
    setCursor(day);
  };

  return (
    <div ref={box} className="flex flex-col gap-2">
      {field && (
        <Input
          aria-label="Date"
          value={typed}
          placeholder="YYYY-MM-DD"
          spellCheck={false}
          autoComplete="off"
          className="h-8 tabular-nums"
          // What is typed next is a new search, not more of the date that is there.
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setTyped(event.target.value);
            const found = lookUp(event.target.value, cursor);
            if (found) move(found.to);
            setNamed(found?.day ? isoDay(found.day) : null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "Enter") return;
            event.preventDefault();
            dayCell(box.current, isoDay(cursor))?.focus();
          }}
        />
      )}
      <div className="flex items-center gap-0.5">
        <span aria-live="polite" className="min-w-0 flex-1 truncate pl-2 text-[13px] font-semibold">{monthLabel(cursor)}</span>
        <button type="button" aria-label="Previous month" className={monthButton} onClick={() => move(addMonths(cursor, -1))}><ChevronLeft className="size-4" /></button>
        <button type="button" aria-label="Next month" className={monthButton} onClick={() => move(addMonths(cursor, 1))}><ChevronRight className="size-4" /></button>
      </div>
      <MonthGrid
        month={cursor}
        cursor={cursor}
        today={today}
        weekStart={weekStart}
        selected={value}
        narrow
        onMove={move}
        onEnter={onPick}
        weekdayClassName="mb-0.5 text-center text-[11px] leading-6 text-muted-foreground"
        dayClassName={({ key, today, outside }) => cn(
          "flex h-8 w-8 cursor-default items-center justify-center rounded-md text-[13px] tabular-nums outline-none select-none hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring/50",
          outside && "text-muted-foreground/60",
          today && "font-semibold text-primary",
          key === named && "bg-primary/15 ring-2 ring-primary/60 ring-inset hover:bg-primary/20",
          value && key === isoDay(value) && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
        )}
        dayProps={(day) => ({ onClick: () => onPick(day) })}
      >
        {(day) => day.day}
      </MonthGrid>
      {!sameDay(today, value) && (
        <button type="button" onClick={() => onPick(today)} className="press h-7 rounded-md text-[13px] text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">Today</button>
      )}
    </div>
  );
}

/** What a popover around the picker needs: as wide as seven days. */
export const DATE_POPOVER = "w-auto p-2";
