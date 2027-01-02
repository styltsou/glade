/**
 * Days as year, month and day, and the Moment.js-style formats that name them. A day is not a
 * moment: `new Date("2027-01-05")` is midnight UTC, which is January 4 in the Americas.
 */

export interface Day {
  year: number;
  /** 1 to 12 */
  month: number;
  day: number;
}

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const short = (names: string[]) => names.map((name) => name.slice(0, 3));

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The day the local clock shows. */
export function dayOf(date: Date): Day {
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

/** UTC is only the calculator here: nothing is read in it or shown from it. */
function utc({ year, month, day }: Day): Date {
  const date = new Date(0);
  // Not Date.UTC, which takes the years 0 to 99 for 1900 to 1999.
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

export function isRealDay(day: Day): boolean {
  const date = utc(day);
  return date.getUTCFullYear() === day.year && date.getUTCMonth() + 1 === day.month && date.getUTCDate() === day.day;
}

/** Negative when `a` is the earlier one, 0 for the same day. */
export function compareDays(a: Day, b: Day): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${(!teen && ["th", "st", "nd", "rd"][n % 10]) || "th"}`;
}

interface DateToken {
  write: (day: Day) => string;
  /** What it can look like in a name. */
  pattern: string;
  /** What that says about the day. A weekday says nothing by itself. */
  read?: (text: string) => Partial<Day>;
}

const DATE_TOKENS: Record<string, DateToken> = {
  YYYY: { write: (d) => pad(d.year, 4), pattern: "\\d{4}", read: (t) => ({ year: Number(t) }) },
  // As Moment.js reads them: 69 to 99 are the last century's.
  YY: { write: (d) => pad(d.year % 100), pattern: "\\d{2}", read: (t) => ({ year: Number(t) + (Number(t) > 68 ? 1900 : 2000) }) },
  MMMM: { write: (d) => MONTHS[d.month - 1], pattern: MONTHS.join("|"), read: (t) => ({ month: MONTHS.indexOf(t) + 1 }) },
  MMM: { write: (d) => short(MONTHS)[d.month - 1], pattern: short(MONTHS).join("|"), read: (t) => ({ month: short(MONTHS).indexOf(t) + 1 }) },
  MM: { write: (d) => pad(d.month), pattern: "\\d{2}", read: (t) => ({ month: Number(t) }) },
  M: { write: (d) => String(d.month), pattern: "\\d{1,2}", read: (t) => ({ month: Number(t) }) },
  DD: { write: (d) => pad(d.day), pattern: "\\d{2}", read: (t) => ({ day: Number(t) }) },
  D: { write: (d) => String(d.day), pattern: "\\d{1,2}", read: (t) => ({ day: Number(t) }) },
  Do: { write: (d) => ordinal(d.day), pattern: "\\d{1,2}(?:st|nd|rd|th)", read: (t) => ({ day: parseInt(t, 10) }) },
  dddd: { write: (d) => WEEKDAYS[utc(d).getUTCDay()], pattern: WEEKDAYS.join("|") },
  ddd: { write: (d) => short(WEEKDAYS)[utc(d).getUTCDay()], pattern: short(WEEKDAYS).join("|") },
};

const TIME_TOKENS: Record<string, (time: Date) => string> = {
  HH: (t) => pad(t.getHours()),
  H: (t) => String(t.getHours()),
  hh: (t) => pad(t.getHours() % 12 || 12),
  h: (t) => String(t.getHours() % 12 || 12),
  mm: (t) => pad(t.getMinutes()),
  ss: (t) => pad(t.getSeconds()),
  A: (t) => (t.getHours() < 12 ? "AM" : "PM"),
  a: (t) => (t.getHours() < 12 ? "am" : "pm"),
};

type Part = { text: string } | { token: string };

/** `[text]`, then runs of a letter cut as Moment.js cuts them, then any other character. */
const PARTS = /\[([^[\]]*)\]|(Mo|MM?M?M?|Do|DDDo|DD?D?D?|do|dd?d?d?|YYYYYY|YYYYY|YYYY|YY|HH?|hh?|mm?|ss?|[A-Za-z])|([^])/g;

/** A format's tokens and plain text. Which letters mean something is the caller's to check. */
function partsOf(format: string): Part[] {
  return [...format.matchAll(PARTS)].map(([, bracketed, token, other]) => (token ? { token } : { text: bracketed ?? other }));
}

/** A day and time in a format, or null when the format has letters Glade doesn't know. */
export function formatMoment(format: string, day: Day, time: Date): string | null {
  let out = "";
  for (const part of partsOf(format)) {
    if ("text" in part) out += part.text;
    else if (part.token in DATE_TOKENS) out += DATE_TOKENS[part.token].write(day);
    else if (part.token in TIME_TOKENS) out += TIME_TOKENS[part.token](time);
    else return null;
  }
  return out;
}

/** A way to name days, which each name can be read back from. */
export interface DayFormat {
  write: (day: Day) => string;
  /** The day a name stands for, or null when it isn't exactly how this format writes one. */
  read: (name: string) => Day | null;
}

/** What can't be in a file or folder name, on any system: the folder may be synced to another. */
const BAD_CHARACTER = /[\\:*?"<>|\u0000-\u001f]/;

/** Why a path made from a format can't be a note's, or null. */
export function badName(path: string): string | null {
  const bad = BAD_CHARACTER.exec(path);
  if (bad) return bad[0] < " " ? "A file name can't contain line breaks or control characters." : `A file name can't contain ${bad[0]}`;
  const segments = path.split("/");
  if (segments.some((s) => !s.trim())) return "Put something before and after each /";
  if (segments.some((s) => s.startsWith("."))) return "A name starting with a dot would hide the note.";
  if (segments.some((s) => /^\s|[\s.]$/.test(s))) return "A name can't start with a space, or end with a space or a dot.";
  return null;
}

/** A format for the names of daily notes, or what is wrong with it. */
export function parseDayFormat(format: string): DayFormat | { error: string } {
  const parts = partsOf(format);
  const tokens = parts.flatMap((part) => ("token" in part ? [part.token] : []));
  const unknown = tokens.find((token) => !(token in DATE_TOKENS));
  if (unknown) return { error: `Glade can't use “${unknown}” in a date format. Put plain text in [brackets].` };

  const said = Object.assign({}, ...tokens.map((token) => DATE_TOKENS[token].read?.("1") ?? {}));
  const missing = (["year", "month", "day"] as const).filter((part) => !(part in said));
  if (missing.length) return { error: `The format needs the year, month and day, and has no ${missing.join(" or ")}.` };

  const write = (day: Day) => parts.map((part) => ("text" in part ? part.text : DATE_TOKENS[part.token].write(day))).join("");
  const pattern = new RegExp(
    `^${parts.map((part) => ("text" in part ? part.text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&") : `(${DATE_TOKENS[part.token].pattern})`)).join("")}$`,
  );
  const read = (name: string): Day | null => {
    const found = pattern.exec(name);
    if (!found) return null;
    const day: Day = Object.assign({ year: 0, month: 0, day: 0 }, ...tokens.map((token, i) => DATE_TOKENS[token].read?.(found[i + 1]) ?? {}));
    return isRealDay(day) && write(day) === name ? day : null;
  };

  const bad = badName(write({ year: 2027, month: 1, day: 5 }));
  if (bad) return { error: bad };
  // `YYYYMD` writes January 11 and November 1 alike. A leap year has every month and day there is.
  for (let at = utc({ year: 2028, month: 1, day: 1 }); at.getUTCFullYear() === 2028; at.setUTCDate(at.getUTCDate() + 1)) {
    const day = { year: 2028, month: at.getUTCMonth() + 1, day: at.getUTCDate() };
    const back = read(write(day));
    if (!back || compareDays(back, day) !== 0) return { error: "Two days could get the same name. Separate the day, month and year, or use MM and DD." };
  }
  return { write, read };
}

/** `2027-01-05`, as it is written in a note's properties. */
export const isoDay = (day: Day): string => `${pad(day.year, 4)}-${pad(day.month)}-${pad(day.day)}`;

const fromUtc = (date: Date): Day => ({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });

export function addDays(day: Day, count: number): Day {
  return fromUtc(utc({ ...day, day: day.day + count }));
}

/** The same day in another month, or that month's last one: January 31 and a month is February 28. */
export function addMonths(day: Day, count: number): Day {
  const first = fromUtc(utc({ year: day.year, month: day.month + count, day: 1 }));
  return { ...first, day: Math.min(day.day, daysIn(first)) };
}

const daysIn = (day: Day): number => fromUtc(utc({ year: day.year, month: day.month + 1, day: 0 })).day;

export const sameDay = (a: Day | null, b: Day | null): boolean => !!a && !!b && compareDays(a, b) === 0;
export const sameMonth = (a: Day, b: Day): boolean => a.year === b.year && a.month === b.month;

/** What a file can't say: a year of five digits, or before year 1. */
export const isWritableDay = (day: Day): boolean => day.year >= 1 && day.year <= 9999;

export type WeekStart = "monday" | "sunday";

/** The six weeks a month is shown in, so that every month is as tall. */
export function monthDays(month: Day, weekStart: WeekStart): Day[] {
  const first = { ...month, day: 1 };
  const before = (utc(first).getUTCDay() - (weekStart === "monday" ? 1 : 0) + 7) % 7;
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - before));
}

/** The names over a month's columns. */
export const weekdayNames = (weekStart: WeekStart): string[] =>
  weekStart === "monday" ? [...WEEKDAYS.slice(1), WEEKDAYS[0]] : WEEKDAYS;

/** How the system's language starts its weeks. Monday when it doesn't say. */
export function systemWeekStart(language = globalThis.navigator?.language): WeekStart {
  try {
    const locale = new Intl.Locale(language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
    return first === 7 ? "sunday" : "monday";
  } catch {
    return "monday";
  }
}

export const monthLabel = (day: Day): string => `${MONTHS[day.month - 1]} ${day.year}`;
/** `January 5, 2027` */
export const dayLabel = (day: Day): string => `${MONTHS[day.month - 1]} ${day.day}, ${day.year}`;
/** `Tuesday, January 5, 2027`, the year only when it isn't `in` this one. */
export function longDayLabel(day: Day, year?: number): string {
  return `${WEEKDAYS[utc(day).getUTCDay()]}, ${MONTHS[day.month - 1]} ${day.day}${day.year === year ? "" : `, ${day.year}`}`;
}

export interface WrittenDate {
  day: Day;
  /** The time it has, as `HH:mm`, or null. */
  time: string | null;
}

const WRITTEN = /^(\d{4})-(\d{2})-(\d{2})(?:(?:[Tt]|[ \t]+)(\d{2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?[ \t]*(?:[Zz]|[+-]\d{2}(?::?\d{2})?)?)?$/;

/**
 * The day a property's text names: the one that is written, whatever time zone follows it. Null for
 * anything that could mean more than one thing, such as 05/01/2027.
 */
export function readDate(text: unknown): WrittenDate | null {
  const found = typeof text === "string" ? WRITTEN.exec(text.trim()) : null;
  if (!found) return null;
  const day = { year: Number(found[1]), month: Number(found[2]), day: Number(found[3]) };
  if (!isRealDay(day) || Number(found[4] ?? 0) > 23 || Number(found[5] ?? 0) > 59) return null;
  return { day, time: found[4] ? `${found[4]}:${found[5]}` : null };
}

/** The same text on another day: a time after it stays. */
export const withDay = (text: string, day: Day): string => isoDay(day) + text.trim().slice(10);
