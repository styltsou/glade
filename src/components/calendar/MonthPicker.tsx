import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addMonths, isWritableDay, MONTHS, sameMonth, type Day } from "@/lib/calendarDates";
import { cn } from "@/lib/utils";
import { monthButton } from "./DatePicker";

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 };

/** `2027-01`, as the days of that month start. */
export const monthKey = ({ year, month }: Day) => `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;

/** A year of months to go to one far away. Opens with the keyboard on the month that is shown. */
export function MonthPicker({ value, today, marked, onPick }: {
  value: Day;
  today: Day;
  /** The months that have something, by `monthKey`. */
  marked: Set<string>;
  onPick: (month: Day) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  /** The keyboard went to a month, which may only be there after the next render. */
  const moved = useRef(true);
  const [cursor, setCursor] = useState<Day>({ ...value, day: 1 });

  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [cursor]);

  const move = (next: Day) => {
    if (isWritableDay(next)) setCursor(next);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = STEPS[event.key];
    if (step === undefined && event.key !== "Home") return;
    event.preventDefault();
    const next = step === undefined ? { ...today, day: 1 } : addMonths(cursor, step);
    if (!isWritableDay(next) || sameMonth(next, cursor)) return;
    moved.current = true;
    move(next);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-0.5">
        <span aria-live="polite" className="min-w-0 flex-1 pl-2 text-[13px] font-semibold tabular-nums">{cursor.year}</span>
        <button type="button" aria-label="Previous year" className={monthButton} onClick={() => move(addMonths(cursor, -12))}><ChevronLeft className="size-4" /></button>
        <button type="button" aria-label="Next year" className={monthButton} onClick={() => move(addMonths(cursor, 12))}><ChevronRight className="size-4" /></button>
      </div>
      <div ref={grid} role="grid" aria-label={`Months of ${cursor.year}`} onKeyDown={onKeyDown} className="flex flex-col gap-0.5">
        {[0, 3, 6, 9].map((row) => (
          <div key={row} role="row" className="grid grid-cols-3 gap-0.5">
            {MONTHS.slice(row, row + 3).map((name, i) => {
              const month: Day = { year: cursor.year, month: row + i + 1, day: 1 };
              const shown = sameMonth(month, value);
              const current = sameMonth(month, today);
              const has = marked.has(monthKey(month));
              return (
                <button
                  key={name}
                  type="button"
                  role="gridcell"
                  tabIndex={sameMonth(month, cursor) ? 0 : -1}
                  aria-label={`${name} ${month.year}${has ? ", has notes" : ""}`}
                  aria-current={current ? "date" : undefined}
                  aria-selected={shown}
                  onClick={() => onPick(month)}
                  className={cn(
                    "relative flex h-9 w-16 cursor-pointer items-center justify-center rounded-md text-[13px] outline-none select-none hover:bg-foreground/[0.07] active:bg-foreground/[0.11] focus-visible:ring-2 focus-visible:ring-ring/50",
                    current && "font-semibold text-primary",
                    shown && "bg-primary font-semibold text-primary-foreground hover:bg-primary active:bg-primary",
                  )}
                >
                  {name.slice(0, 3)}
                  {has && <span aria-hidden className={cn("absolute bottom-1 size-1 rounded-full", shown ? "bg-primary-foreground/70" : "bg-foreground/30")} />}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
