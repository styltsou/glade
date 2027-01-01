import { useLayoutEffect, useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { addDays, addMonths, isoDay, isWritableDay, longDayLabel, monthDays, monthLabel, sameDay, sameMonth, weekdayNames, type Day, type WeekStart } from "@/lib/calendarDates";
import { cn } from "@/lib/utils";

export interface DayState {
  /** `2027-01-05` */
  key: string;
  today: boolean;
  /** In the month before or after the one shown. */
  outside: boolean;
}

interface MonthGridProps {
  /** Any day in the month shown. */
  month: Day;
  /** The one day `Tab` stops at. */
  cursor: Day;
  today: Day;
  weekStart: WeekStart;
  /** The keyboard went to a day, perhaps in another month. */
  onMove: (day: Day) => void;
  onEnter: (day: Day, cell: HTMLElement) => void;
  selected?: Day | null;
  /** Weekdays as one letter. */
  narrow?: boolean;
  className?: string;
  weekClassName?: string;
  weekdayClassName?: string;
  dayClassName: (state: DayState) => string;
  /** Said after the date. */
  describe?: (state: DayState) => string;
  dayProps?: (day: Day, state: DayState) => HTMLAttributes<HTMLDivElement>;
  children: (day: Day, state: DayState) => ReactNode;
}

/** The day cell for a date in this grid. */
export const dayCell = (grid: ParentNode | null, key: string) => grid?.querySelector<HTMLElement>(`[data-day="${key}"]`) ?? null;

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** Six weeks of days, with the keyboard for them: the calendar's month, and the date picker's. */
export function MonthGrid({
  month, cursor, today, weekStart, onMove, onEnter, selected, narrow, className, weekClassName, weekdayClassName, dayClassName, describe, dayProps, children,
}: MonthGridProps) {
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  /** Whether the keyboard is on a day: its cell may be gone once today is another one. */
  const inside = useRef(false);
  const days = monthDays(month, weekStart);

  // The day the keyboard went to may only be there now.
  useLayoutEffect(() => {
    if (!moved.current && !inside.current) return;
    moved.current = false;
    dayCell(grid.current, isoDay(cursor))?.focus();
  }, [cursor]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const cell = event.target as HTMLElement;
    // Keys for something inside a day are its own.
    if (!cell.dataset.day || event.ctrlKey || event.metaKey || event.altKey) return;
    const step = STEPS[event.key];
    const next = step !== undefined ? addDays(cursor, step)
      : event.key === "PageUp" || event.key === "PageDown" ? addMonths(cursor, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1))
      : event.key === "Home" ? today
      : null;
    if (next) {
      event.preventDefault();
      if (!isWritableDay(next) || sameDay(next, cursor)) return;
      moved.current = true;
      onMove(next);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onEnter(cursor, cell);
    }
  };

  return (
    <div
      ref={grid}
      role="grid"
      aria-label={monthLabel(month)}
      onKeyDown={onKeyDown}
      className={className}
      onFocus={(event) => (inside.current = !!(event.target as HTMLElement).dataset.day)}
      onBlur={() => (inside.current = false)}
    >
      <div role="row" className={cn("grid grid-cols-7", weekdayClassName)}>
        {weekdayNames(weekStart).map((name) => (
          <div key={name} role="columnheader" aria-label={name}>{name.slice(0, narrow ? 1 : 3)}</div>
        ))}
      </div>
      {Array.from({ length: 6 }, (_, week) => (
        <div key={week} role="row" className={cn("grid grid-cols-7", weekClassName)}>
          {days.slice(week * 7, week * 7 + 7).map((day) => {
            const state = { key: isoDay(day), today: sameDay(day, today), outside: !sameMonth(day, month) };
            const about = describe?.(state);
            return (
              <div
                key={state.key}
                role="gridcell"
                data-day={state.key}
                tabIndex={sameDay(day, cursor) ? 0 : -1}
                aria-label={longDayLabel(day) + (about ? `, ${about}` : "")}
                aria-current={state.today ? "date" : undefined}
                aria-selected={selected === undefined ? undefined : sameDay(day, selected)}
                {...dayProps?.(day, state)}
                className={dayClassName(state)}
              >
                {children(day, state)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
