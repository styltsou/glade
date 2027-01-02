import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { CalendarClock, CalendarDays, CalendarPlus, CalendarX2, ChevronLeft, ChevronRight, Columns2, FilePlus2, FileText, PanelTop, Plus } from "lucide-react";
import { FileIcon } from "@/components/FileIcon";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuSeparator, ContextMenuShortcut, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip, TruncatedTip } from "@/components/ui/tooltip";
import { calendarDays, type CalendarDay, type DatedNote } from "@/lib/calendar";
import { addMonths, isWritableDay, longDayLabel, MONTHS, readDate, type Day } from "@/lib/calendarDates";
import { dailySettings, isSetUp } from "@/lib/dailyNotes";
import { keepOnDoubleClick } from "@/lib/doubleOpen";
import { formatClick } from "@/lib/keybindings";
import { dragGhost } from "@/lib/paneDnd";
import { baseName } from "@/lib/paths";
import type { OpenMode } from "@/lib/tabs";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { DatePicker, DATE_POPOVER, monthButton } from "./DatePicker";
import { dayCell, MonthGrid, type DayState } from "./MonthGrid";
import { MonthPicker } from "./MonthPicker";
import { useToday, useWeekStart } from "./useToday";

const NOTHING: CalendarDay = { daily: null, notes: [] };
/** The height of a day's number with the space around it, and of a note under it, in px. */
const NUMBER = 34;
const NOTE = 22;
/** Below this width, in px, a day has no room for names. */
const NARROW = 560;
/** How long a dragged note waits over an arrow before the month changes, and between months after that. */
const TURN_MS = 600;

type Press = { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; button?: number };
/** The same keys as in the sidebar. A plain click takes the calendar's place, or the other pane in a split. */
const modeOf = (event: Press): OpenMode => (event.ctrlKey || event.metaKey || event.button === 1 ? "tab" : event.altKey ? "side" : "calendar");
const openNote = (path: string, event: Press) => void useStore.getState().openNote(path, modeOf(event));
const openDaily = (day: Day, event: Press) => void useStore.getState().openDaily(day, modeOf(event));
/** A plain click on a note: a second one gives it a tab of its own. */
const clickNote = (path: string, event: MouseEvent) => {
  if (modeOf(event) !== "calendar") openNote(path, event);
  else keepOnDoubleClick(event, path, () => openNote(path, event), "calendar");
};
const newNote = (day: Day, event: Press) => void useStore.getState().newNoteOn(day, modeOf(event));
/** A middle click does what it does on a link. */
const onMiddle = (open: (event: MouseEvent) => void) => (event: MouseEvent) => {
  if (event.button !== 1) return;
  event.preventDefault();
  event.stopPropagation();
  open(event);
};
const dayFrom = (key: string) => readDate(key)!.day;

/** A note to change the date of, and where it is on screen. */
type Moving = { note: DatedNote; at: DOMRect };
type Anchor = { current: { getBoundingClientRect: () => DOMRect } };

/** The folder's notes by day: its daily notes, and every note with a `date`. */
export function CalendarView({ root }: { root: string }) {
  const entries = useStore((s) => s.entries);
  const info = useStore((s) => s.daily);
  const naming = useStore((s) => s.noteLabel);
  const loaded = useStore((s) => s.isVaultLoaded);
  const at = useStore((s) => s.calendarAt);
  const setAt = useStore((s) => s.setCalendarAt);
  const loadDaily = useStore((s) => s.loadDaily);
  const coming = useStore((s) => s.comingDays);
  const today = useToday();
  const weekStart = useWeekStart();
  const days = useMemo(() => calendarDays(entries, info && isSetUp(info) ? dailySettings(info) : null, naming), [entries, info, naming]);
  const month = at?.month ?? today;
  const cursor = at?.day ?? today;

  const body = useRef<HTMLDivElement>(null);
  const { narrow, fits } = useRoom(body);
  const [list, setList] = useState<{ key: string; cell: HTMLElement } | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<{ key: string; note: DatedNote | null } | null>(null);
  // `menu` outlives it, for what is in it while it goes away.
  const [menuOpen, setMenuOpen] = useState(false);
  /** What the open menu is about, which stays lit. */
  const held = menuOpen ? menu : null;

  // What is there when the calendar opens, or only goes then, is not seen coming or going.
  const ready = loaded && !!info;
  const [still, setStill] = useState(true);
  useEffect(() => {
    if (!ready) return setStill(true);
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => setStill(false))));
    return () => cancelAnimationFrame(frame);
  }, [ready]);

  // Obsidian may have changed its part.
  useEffect(() => void loadDaily(), [loadDaily]);

  // The day its list points at may not be shown any more, as after midnight.
  useEffect(() => setList(null), [month.year, month.month]);

  const show = (day: Day) => {
    if (!isWritableDay(day)) return;
    setList(null);
    setAt({ day, month: day });
  };
  const turn = (months: number) => show(addMonths({ ...month, day: cursor.day }, months));
  const turnRef = useRef(turn);
  turnRef.current = turn;
  const drag = useNoteDrag(body, turnRef);

  // What a popover showed stays in it while it goes away.
  const shownList = useLast(list);
  const shownMoving = useLast(moving);
  const menuDay = menu && dayFrom(menu.key);

  return (
    <section ref={body} aria-label={`Calendar of ${baseName(root)}`} className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex h-14 shrink-0 items-center gap-1 pr-3 pl-5">
        <h1 aria-live="polite" className="flex min-w-0 flex-1 text-xl font-semibold tracking-[-0.015em]">
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger className="-ml-2 flex h-9 min-w-0 cursor-pointer items-center rounded-lg px-2 outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.09]">
              <span className="truncate">{MONTHS[month.month - 1]} <span className="font-normal text-muted-foreground">{month.year}</span></span>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={8} className={DATE_POPOVER} aria-label="Go to month" onOpenAutoFocus={(event) => event.preventDefault()}>
              <MonthPicker
                value={month}
                today={today}
                onPick={(to) => {
                  setPicking(false);
                  turn((to.year - month.year) * 12 + to.month - month.month);
                }}
              />
            </PopoverContent>
          </Popover>
        </h1>
        <Button variant="ghost" size="sm" className="mr-1 text-muted-foreground hover:text-foreground" onClick={() => show(today)}>Today</Button>
        <Tip label="Previous month"><button type="button" aria-label="Previous month" data-turn="-1" className={monthButton} onClick={() => turn(-1)}><ChevronLeft className="size-4" /></button></Tip>
        <Tip label="Next month"><button type="button" aria-label="Next month" data-turn="1" className={monthButton} onClick={() => turn(1)}><ChevronRight className="size-4" /></button></Tip>
      </header>

      <ContextMenu onOpenChange={setMenuOpen}>
        <ContextMenuTrigger
          asChild
          onContextMenuCapture={(event) => {
            const cell = (event.target as Element).closest<HTMLElement>("[data-day]");
            if (!cell) return event.preventDefault();
            const key = cell.dataset.day!;
            const path = (event.target as Element).closest<HTMLElement>("[data-note]")?.dataset.note;
            setMenu({ key, note: days.get(key)?.notes.find((note) => note.path === path) ?? null });
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col">
            <MonthGrid
              month={month}
              cursor={cursor}
              today={today}
              weekStart={weekStart}
              narrow={narrow}
              onMove={show}
              onEnter={(_, cell) => setList({ key: cell.dataset.day!, cell })}
              className="flex min-h-0 flex-1 flex-col"
              weekdayClassName={cn("shrink-0 border-b border-border/60 pb-1.5 text-[11px] font-medium text-muted-foreground", narrow ? "text-center" : "*:pl-2.5")}
              weekClassName="min-h-0 flex-1 border-b border-border/60 last:border-b-0"
              dayClassName={({ key, outside }) => cn(
                "group/day relative flex min-h-0 min-w-0 cursor-default flex-col overflow-hidden border-r border-border/60 outline-none last:border-r-0",
                HOVER,
                "hover:bg-foreground/[0.025] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
                outside && "bg-foreground/[0.018]",
                (list?.key === key || (held?.key === key && !held.note)) && "bg-foreground/[0.04] hover:bg-foreground/[0.04]",
                drag.over === key && "bg-primary/10 ring-1 ring-primary/50 ring-inset hover:bg-primary/10",
              )}
              describe={({ key }) => {
                const { daily, notes } = days.get(key) ?? NOTHING;
                return [daily && "daily note", notes.length > 0 && `${notes.length} ${daily ? "other " : ""}${notes.length === 1 ? "note" : "notes"}`].filter(Boolean).join(", ");
              }}
              dayProps={(day, { key }) => ({
                onClick: (event) => {
                  if (drag.justDropped()) return;
                  setAt({ day, month });
                  // Only a note that is there: a double click on an empty day is too easily made.
                  const daily = days.get(key)?.daily;
                  if (narrow) setList({ key, cell: event.currentTarget });
                  else if (daily && modeOf(event) === "calendar") keepOnDoubleClick(event, daily, () => openDaily(day, event), "calendar");
                  else openDaily(day, event);
                },
                onAuxClick: onMiddle((event) => {
                  setAt({ day, month });
                  openDaily(day, event);
                }),
              })}
            >
              {(day, state) => (
                <DayContent
                  day={day}
                  state={state}
                  found={days.get(state.key) ?? NOTHING}
                  coming={coming.includes(state.key)}
                  still={still || !ready}
                  narrow={narrow}
                  fits={fits}
                  dragging={drag.path}
                  held={held?.note?.path ?? null}
                  onNotePointerDown={drag.start}
                  justDropped={drag.justDropped}
                  onAdd={(event) => {
                    setAt({ day, month });
                    newNote(day, event);
                  }}
                  onMore={(cell) => {
                    setAt({ day, month });
                    setList({ key: state.key, cell });
                  }}
                />
              )}
            </MonthGrid>
          </div>
        </ContextMenuTrigger>
        {menu && menuDay && (
          <ContextMenuContent className="min-w-48">
            {menu.note
              ? <NoteMenu note={menu.note} />
              : <DayMenu day={menuDay} exists={!!days.get(menu.key)?.daily} />}
          </ContextMenuContent>
        )}
      </ContextMenu>

      {loaded && days.size === 0 && (
        <p className="shrink-0 border-t border-border/60 px-5 py-2.5 text-[13px] text-muted-foreground">
          Click a day to start its daily note. Notes with a <span className="text-foreground">date</span> property appear here too.
        </p>
      )}

      <Popover open={!!list} onOpenChange={(open) => { if (!open) setList(null); }}>
        <PopoverAnchor virtualRef={{ current: shownList?.cell ?? null } as unknown as Anchor} />
        {shownList && (
          <PopoverContent
            side="right"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="w-72 p-1.5"
            aria-label={longDayLabel(dayFrom(shownList.key), today.year)}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (!document.activeElement || document.activeElement === document.body) dayCell(body.current, shownList.key)?.focus();
            }}
          >
            <DayList
              day={dayFrom(shownList.key)}
              year={today.year}
              found={days.get(shownList.key) ?? NOTHING}
              onDone={() => setList(null)}
              onMove={(next) => {
                setList(null);
                setMoving(next);
              }}
            />
          </PopoverContent>
        )}
      </Popover>

      <Popover open={!!moving} onOpenChange={(open) => { if (!open) setMoving(null); }}>
        <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => shownMoving?.at ?? new DOMRect() } } as Anchor} />
        {shownMoving && (
          <PopoverContent
            align="start"
            collisionPadding={8}
            className={DATE_POPOVER}
            aria-label={`Change the date of ${shownMoving.note.label}`}
            onOpenAutoFocus={(event) => event.preventDefault()}
          >
            <DatePicker
              field
              value={readDate(shownMoving.note.date)!.day}
              onPick={(day) => {
                setMoving(null);
                void useStore.getState().changeNoteDate(shownMoving.note.path, shownMoving.note.date, day);
              }}
            />
          </PopoverContent>
        )}
      </Popover>
    </section>
  );
}

function useLast<T>(value: T | null): T | null {
  const last = useRef(value);
  if (value) last.current = value;
  return last.current;
}

/** How many notes a day has room for under its number, or whether it has none for names at all. */
function useRoom(body: React.RefObject<HTMLElement>) {
  const [room, setRoom] = useState({ narrow: false, fits: 3 });
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => {
      const week = el.querySelectorAll<HTMLElement>('[role="row"]')[1];
      const fits = Math.floor(((week?.clientHeight || NUMBER + 3 * NOTE) - NUMBER) / NOTE);
      const narrow = (el.clientWidth || NARROW) < NARROW || fits < 1;
      setRoom((was) => (was.narrow === narrow && was.fits === fits ? was : { narrow, fits }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [body]);
  return room;
}

/** Just enough to take the edge off. Out faster than in, or the days the pointer crosses leave a trail. */
const HOVER = "transition-[background-color] duration-[50ms] ease-[ease] hover:duration-[80ms]";

function DayContent({ day, state, found, coming, still, narrow, fits, dragging, held, onNotePointerDown, justDropped, onAdd, onMore }: {
  day: Day;
  state: DayState;
  found: CalendarDay;
  /** Its daily note is being opened. */
  coming: boolean;
  /** Nothing moves. */
  still: boolean;
  narrow: boolean;
  fits: number;
  dragging: string | null;
  /** The note whose menu is open. */
  held: string | null;
  onNotePointerDown: (event: ReactPointerEvent, note: DatedNote, from: DayState) => void;
  justDropped: () => boolean;
  onAdd: (event: MouseEvent) => void;
  onMore: (cell: HTMLElement) => void;
}) {
  const { daily, notes } = found;
  const number = (
    // At 12px WebKitGTK draws the digits a third of a pixel low in today's circle; at 13px they are centered.
    <span className={cn(
      "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[13px] tabular-nums",
      state.today ? "bg-primary font-semibold text-primary-foreground" : state.outside ? "text-muted-foreground/60" : "text-foreground/80",
    )}>{day.day}</span>
  );
  // Always there, so that it can come and go.
  const marked = !!daily || coming;
  const mark = (
    <span
      data-daily={marked ? "" : undefined}
      className={cn(
        "size-1.5 shrink-0 rounded-full bg-primary",
        !still && "transition-[opacity,scale,width,margin] ease-(--ease-ui) motion-reduce:transition-[opacity]",
        marked ? "duration-[180ms]" : "scale-[0.4] opacity-0 duration-[120ms] motion-reduce:scale-100",
        marked && state.outside && "opacity-50",
        // The other dots are centered without it.
        !marked && narrow && "-mr-0.5 w-0",
        // Clear of today's circle, or the two look like one shape.
        state.today && !narrow && "ml-0.5",
      )}
    />
  );

  if (narrow) return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-0.5 pt-1">
      {number}
      <span aria-hidden className="flex h-1.5 items-center gap-0.5">
        {mark}
        {notes.slice(0, 3).map((note) => <span key={note.path} className="size-1.5 rounded-full bg-foreground/30" />)}
      </span>
    </div>
  );

  // One line says how many more there are, in the place of a note.
  const shown = notes.length > fits ? notes.slice(0, fits - 1) : notes;
  return <>
    <div className="flex h-[34px] shrink-0 items-center gap-1 pr-2 pl-1.5">
      {number}
      {mark}
      <Tip label="New note on this day">
        <button
          type="button"
          tabIndex={-1}
          aria-label="New note on this day"
          onClick={(event) => {
            // The day's own click is its daily note.
            event.stopPropagation();
            onAdd(event);
          }}
          onAuxClick={onMiddle(onAdd)}
          className={cn(
            "-mr-1 ml-auto flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-primary/15 hover:text-primary active:bg-primary/25",
            "scale-90 opacity-0 transition-[opacity,scale,background-color,color] duration-[50ms] ease-(--ease-ui) group-hover/day:scale-100 group-hover/day:opacity-100 group-hover/day:duration-[80ms] active:scale-95 motion-reduce:scale-100 [[data-dragging-tab]_&]:opacity-0",
          )}
        >
          <Plus aria-hidden className="size-3.5" />
        </button>
      </Tip>
    </div>
    <div className="flex min-h-0 flex-col gap-0.5 px-1">
      {shown.map((note) => (
        <TruncatedTip key={note.path} label={note.label} align="start">
          <button
            type="button"
            tabIndex={-1}
            data-note={note.path}
            onPointerDown={(event) => onNotePointerDown(event, note, state)}
            onClick={(event) => {
              event.stopPropagation();
              if (!justDropped()) clickNote(note.path, event);
            }}
            onAuxClick={onMiddle((event) => openNote(note.path, event))}
            className={cn(noteClass(state.outside), held === note.path && "bg-foreground/[0.11]", dragging === note.path && "opacity-40")}
          >
            <NoteFace note={note} />
          </button>
        </TruncatedTip>
      ))}
      {shown.length < notes.length && (
        <button
          type="button"
          tabIndex={-1}
          onClick={(event) => {
            event.stopPropagation();
            onMore(event.currentTarget.closest<HTMLElement>("[data-day]")!);
          }}
          className="h-5 w-full truncate rounded px-1.5 text-left text-xs leading-5 text-muted-foreground outline-none hover:bg-foreground/[0.07] hover:text-foreground"
        >
          {notes.length - shown.length} more
        </button>
      )}
    </div>
  </>;
}

/** A note in its day. What is dragged of it looks the same. */
const noteClass = (outside: boolean) => cn(
  "flex h-5 w-full min-w-0 items-center gap-1.5 rounded px-1.5 text-left text-xs leading-5 outline-none",
  HOVER,
  "bg-foreground/[0.055] hover:bg-foreground/[0.11]",
  outside && "text-muted-foreground",
);

function NoteFace({ note }: { note: DatedNote }) {
  return <>
    <span data-truncate className="min-w-0 flex-1 truncate">{note.label}</span>
    {note.time && <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{note.time}</span>}
  </>;
}

const rowClass = "flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]";

/** Everything on a day, and what can be added to it. */
function DayList({ day, year, found, onDone, onMove }: { day: Day; year: number; found: CalendarDay; onDone: () => void; onMove: (moving: Moving) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const act = (work: () => void) => {
    onDone();
    work();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const rows = [...box.current!.querySelectorAll<HTMLElement>("[data-row]")];
    const now = rows.findIndex((row) => row === document.activeElement || row.parentElement!.contains(document.activeElement));
    rows[(now + step + rows.length) % rows.length]?.focus();
  };
  return (
    <div ref={box} onKeyDown={onKeyDown}>
      <h2 className="px-2 pt-1 pb-1.5 text-[13px] font-semibold">{longDayLabel(day, year)}</h2>
      <div>
        <button type="button" data-row className={rowClass} onClick={(event) => act(() => openDaily(day, event))} onAuxClick={onMiddle((event) => act(() => openDaily(day, event)))}>
          <CalendarDays aria-hidden className="size-4 shrink-0 text-primary" />
          {found.daily ? "Daily note" : "Create daily note"}
        </button>
      </div>
      <div className="max-h-72 overflow-y-auto overscroll-contain">
        {found.notes.map((note) => (
          <ContextMenu key={note.path}>
            <ContextMenuTrigger asChild>
              <div className="group/row relative">
                <button type="button" data-row className={cn(rowClass, "group-focus-within/row:pr-9 group-hover/row:pr-9")} onClick={(event) => act(() => clickNote(note.path, event))} onAuxClick={onMiddle((event) => act(() => openNote(note.path, event)))}>
                  <FileIcon path={note.path} className="size-4 shrink-0 text-muted-foreground" />
                  <TruncatedTip label={note.label} align="start"><span className="min-w-0 flex-1 truncate">{note.label}</span></TruncatedTip>
                  {note.time && <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{note.time}</span>}
                </button>
                <Tip label="Change date">
                  <button
                    type="button"
                    aria-label={`Change the date of ${note.label}`}
                    onClick={(event) => onMove({ note, at: event.currentTarget.parentElement!.getBoundingClientRect() })}
                    className={cn(monthButton, "absolute top-0.5 right-0.5 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100")}
                  >
                    <CalendarClock className="size-4" />
                  </button>
                </Tip>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="min-w-48">
              <NoteMenu note={note} onDone={onDone} />
            </ContextMenuContent>
          </ContextMenu>
        ))}
      </div>
      <div className="mx-1 my-1 h-px bg-border/60" />
      <button type="button" data-row className={cn(rowClass, "text-muted-foreground hover:text-foreground focus-visible:text-foreground")} onClick={(event) => act(() => newNote(day, event))} onAuxClick={onMiddle((event) => act(() => newNote(day, event)))}>
        <Plus aria-hidden className="size-4 shrink-0" />
        New note on this day
      </button>
    </div>
  );
}

const icon = "mr-2 h-4 w-4";

function NoteMenu({ note, onDone }: { note: DatedNote; onDone?: () => void }) {
  const open = (as: Press) => {
    onDone?.();
    openNote(note.path, as);
  };
  return <>
    <ContextMenuItem onSelect={() => open({})}><FileText className={icon} />Open</ContextMenuItem>
    <OpenElsewhere open={open} />
    <ContextMenuSeparator />
    <DateSubmenu note={note} onDone={onDone} />
    <ContextMenuItem variant="destructive" onSelect={() => void useStore.getState().changeNoteDate(note.path, note.date, null)}><CalendarX2 className={icon} />Remove from calendar</ContextMenuItem>
  </>;
}

/** Long enough to cross from the item to the picker, in ms. */
const LEAVE_MS = 120;

/**
 * "Change date" and its level. A menu keeps a level open until the pointer is on another item; this one
 * is large, and goes as soon as the pointer has left both, unless a date is being typed in it.
 */
function DateSubmenu({ note, onDone }: { note: DatedNote; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const stay = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  const leave = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    stay();
    timer.current = setTimeout(() => {
      const item = document.querySelector<HTMLElement>("[data-date-item]");
      const focused = document.activeElement;
      const inside = !!document.querySelector("[data-date-level]")?.contains(focused);
      if (inside && focused instanceof HTMLInputElement) return;
      // To the first level: the item loses its highlight, and the focus doesn't go with the picker, and the keys with it.
      if (inside || focused === item) item?.closest<HTMLElement>('[role="menu"]')?.focus();
      setOpen(false);
    }, LEAVE_MS);
  };
  return (
    <ContextMenuSub open={open} onOpenChange={setOpen}>
      <ContextMenuSubTrigger data-date-item className="gap-2" onPointerEnter={stay} onPointerLeave={leave}>
        <CalendarClock className={icon} />Change date
      </ContextMenuSubTrigger>
      {/* Portalled: the menu clips what overflows it. */}
      <ContextMenuPortal>
        <ContextMenuSubContent
          data-date-level
          className={DATE_POPOVER}
          collisionPadding={8}
          onPointerEnter={stay}
          onPointerLeave={leave}
          // The keyboard gives the level itself the focus; it goes on to the day. The picker can't take it as it mounts, while the first level still holds on to it.
          onFocus={(event) => {
            if (event.target === event.currentTarget) event.currentTarget.querySelector<HTMLElement>('[data-day][tabindex="0"]')?.focus();
          }}
        >
          <MenuDatePicker note={note} onDone={onDone} />
        </ContextMenuSubContent>
      </ContextMenuPortal>
    </ContextMenuSub>
  );
}

/** The date picker as part of a menu. It keeps its keys: the menu would take letters, arrows and Tab for itself. */
function MenuDatePicker({ note, onDone }: { note: DatedNote; onDone?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} onKeyDown={(event) => event.stopPropagation()}>
      <DatePicker
        field
        value={readDate(note.date)!.day}
        onPick={(day) => {
          void useStore.getState().changeNoteDate(note.path, note.date, day);
          // A context menu has no other way to be closed from inside.
          box.current!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          onDone?.();
        }}
      />
    </div>
  );
}

function OpenElsewhere({ open }: { open: (as: Press) => void }) {
  return <>
    <ContextMenuItem onSelect={() => open({ ctrlKey: true })}>
      <PanelTop className={icon} />Open in new tab
      <ContextMenuShortcut>{formatClick("mod")}</ContextMenuShortcut>
    </ContextMenuItem>
    <ContextMenuItem onSelect={() => open({ altKey: true })}>
      <Columns2 className={icon} />Open to the side
      <ContextMenuShortcut>{formatClick("alt")}</ContextMenuShortcut>
    </ContextMenuItem>
  </>;
}

function DayMenu({ day, exists }: { day: Day; exists: boolean }) {
  return <>
    <ContextMenuItem onSelect={() => openDaily(day, {})}>
      {exists ? <CalendarDays className={icon} /> : <CalendarPlus className={icon} />}
      {exists ? "Open daily note" : "Create daily note"}
    </ContextMenuItem>
    {exists && <><OpenElsewhere open={(as) => openDaily(day, as)} /><ContextMenuSeparator /></>}
    <ContextMenuItem onSelect={() => newNote(day, {})}><FilePlus2 className={icon} />New note on this day</ContextMenuItem>
  </>;
}

/** Dragging a note to another day. Held over an arrow in the header, it goes on to other months. */
function useNoteDrag(body: React.RefObject<HTMLElement>, turn: React.RefObject<(months: number) => void>) {
  const [path, setPath] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dropped = useRef(false);
  const cancel = useRef<() => void>();
  useEffect(() => () => cancel.current?.(), []);

  const start = (event: ReactPointerEvent, note: DatedNote, { key: from, outside }: DayState) => {
    if (event.button !== 0) return;
    const { clientX, clientY } = event;
    // Where the note is and how big, so that its copy stays under the pointer where it was taken.
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    // Tinted and ringed to be told from the notes it passes over. The page's colour goes under the see-through tint.
    const look = (
      <div className="rounded bg-background ring-1 ring-primary" style={{ width, height }}>
        <div className={cn(noteClass(outside), "bg-primary/15")}><NoteFace note={note} /></div>
      </div>
    );
    let started = false;
    let target: string | null = null;
    let turning: { by: number; timer: ReturnType<typeof setInterval> } | null = null;

    const stopTurning = () => {
      if (turning) clearInterval(turning.timer);
      turning = null;
    };
    const end = (drop: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKey, true);
      stopTurning();
      cancel.current = undefined;
      if (!started) return;
      delete document.documentElement.dataset.draggingTab;
      dragGhost.set(null);
      setPath(null);
      setOver(null);
      // The click that follows belongs to the drag.
      dropped.current = true;
      setTimeout(() => (dropped.current = false));
      if (drop && target && target !== from) void useStore.getState().changeNoteDate(note.path, note.date, dayFrom(target));
    };
    const onMove = (ev: PointerEvent) => {
      if (!started) {
        if (Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 5) return;
        started = true;
        setPath(note.path);
        document.documentElement.dataset.draggingTab = "";
      }
      dragGhost.set({ look, x: left + ev.clientX - clientX, y: top + ev.clientY - clientY });
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const inside = under && body.current?.contains(under) ? under : null;
      target = inside?.closest<HTMLElement>("[data-day]")?.dataset.day ?? null;
      setOver(target === from ? null : target);
      const by = Number(inside?.closest<HTMLElement>("[data-turn]")?.dataset.turn ?? 0);
      if (by !== (turning?.by ?? 0)) {
        stopTurning();
        if (by) turning = { by, timer: setInterval(() => turn.current?.(by), TURN_MS) };
      }
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape" || !started) return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKey, true);
    cancel.current = onCancel;
  };

  return { path, over, start, justDropped: () => dropped.current };
}
