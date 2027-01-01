import { describe, expect, it } from "vitest";
import { addDays, addMonths, dayOf, formatMoment, isoDay, isRealDay, longDayLabel, monthDays, parseDayFormat, readDate, systemWeekStart, weekdayNames, withDay, type Day } from "./calendarDates";

const day = (year: number, month: number, d: number): Day => ({ year, month, day: d });
const time = new Date(2027, 0, 5, 9, 7, 3);

function usable(format: string) {
  const parsed = parseDayFormat(format);
  if ("error" in parsed) throw new Error(`${format}: ${parsed.error}`);
  return parsed;
}
const error = (format: string) => {
  const parsed = parseDayFormat(format);
  return "error" in parsed ? parsed.error : null;
};

describe("daily note names", () => {
  it.each([
    ["YYYY-MM-DD", "2027-01-05"],
    ["YY.M.D", "27.1.5"],
    ["D MMMM YYYY", "5 January 2027"],
    ["MMM Do, YYYY", "Jan 5th, 2027"],
    ["YYYY/MM/YYYY-MM-DD", "2027/01/2027-01-05"],
    ["dddd YYYY-MM-DD", "Tuesday 2027-01-05"],
    ["YYYY-MM-DD ddd", "2027-01-05 Tue"],
    ["[Day] YYYYMMDD [(log)]", "Day 20270105 (log)"],
    ["YYYY年MM月DD日", "2027年01月05日"],
  ])("writes and reads back %s", (format, name) => {
    const { write, read } = usable(format);
    expect(write(day(2027, 1, 5))).toBe(name);
    expect(read(name)).toEqual(day(2027, 1, 5));
  });

  it("writes each ordinal as it is said", () => {
    const { write } = usable("Do MMMM YYYY");
    const ends = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 30, 31].map((d) => write(day(2027, 1, d)).split(" ")[0]);
    expect(ends).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "30th", "31st"]);
  });

  it("takes only a real date, written just as the format writes it", () => {
    const { read } = usable("YYYY-MM-DD");
    for (const name of ["2027-02-30", "2027-13-01", "2027-00-10", "2027-1-1", "2027-01-05 copy", "x2027-01-05", "2027-02-29", ""]) expect(read(name), name).toBeNull();
    expect(read("2028-02-29")).toEqual(day(2028, 2, 29));
    expect(usable("YYYY-MM-DD dddd").read("2027-01-05 Monday")).toBeNull();
    expect(usable("YYYY/MM/YYYY-MM-DD").read("2026/01/2027-01-05")).toBeNull();
    expect(usable("D MMM YYYY").read("05 Jan 2027")).toBeNull();
  });

  it("says which letters it can't use, rather than guess a name", () => {
    expect(error("YYYY-[W]ww")).toContain("“w”");
    expect(error("YYYY-DDDD")).toContain("“DDDD”");
    expect(error("YYYY-MM-DD HH")).toContain("“HH”");
    expect(error("daily YYYY-MM-DD")).toContain("“d”");
    expect(error("constructor")).toContain("Glade can't use");
  });

  it("needs a whole date", () => {
    expect(error("YYYY-MM")).toContain("no day");
    expect(error("dddd")).toContain("no year or month or day");
    expect(error("")).toContain("no year");
  });

  it("refuses a format in which two days look the same", () => {
    for (const format of ["YYYYMD", "MDYYYY", "MYYYYD", "D1M YYYY"]) expect(error(format), format).toContain("Two days");
    expect(error("DMMYYYY")).toBeNull();
  });

  it("refuses names a file can't have, or that would leave the folder or hide the note", () => {
    for (const format of ["YYYY:MM:DD", "[..]/YYYY-MM-DD", "/YYYY-MM-DD", "YYYY//MM-DD", "YYYY/MM-DD/", "[.]YYYY-MM-DD", "YYYY/[.x]/MM-DD", "YYYY\\MM\\DD", "YYYY-MM-DD.", "YYYY /MM-DD", "YYYY-MM-DD "]) {
      expect(error(format), format).not.toBeNull();
    }
  });
});

it("knows leap days and the days of each month", () => {
  expect(isRealDay(day(2028, 2, 29))).toBe(true);
  expect(isRealDay(day(2100, 2, 29))).toBe(false);
  expect(isRealDay(day(2000, 2, 29))).toBe(true);
  expect(isRealDay(day(2027, 4, 31))).toBe(false);
});

it("takes the day from the local clock, late in the evening and just after midnight", () => {
  expect(dayOf(new Date(2026, 11, 31, 23, 59))).toEqual(day(2026, 12, 31));
  expect(dayOf(new Date(2027, 0, 1, 0, 1))).toEqual(day(2027, 1, 1));
});

it("writes times, and nothing for letters it doesn't know", () => {
  expect(formatMoment("HH:mm:ss H h hh A a", day(2027, 1, 5), time)).toBe("09:07:03 9 9 09 AM am");
  expect(formatMoment("h A", day(2027, 1, 5), new Date(2027, 0, 5, 0, 0))).toBe("12 AM");
  expect(formatMoment("h a", day(2027, 1, 5), new Date(2027, 0, 5, 12, 0))).toBe("12 pm");
  expect(formatMoment("gggg-[W]ww", day(2027, 1, 5), time)).toBeNull();
});

describe("days on a calendar", () => {
  const d = (text: string) => readDate(text)!.day;

  it("moves over the ends of months and years", () => {
    expect(isoDay(addDays(d("2027-12-31"), 1))).toBe("2028-01-01");
    expect(isoDay(addDays(d("2028-03-01"), -1))).toBe("2028-02-29");
    expect(isoDay(addMonths(d("2027-01-31"), 1))).toBe("2027-02-28");
    expect(isoDay(addMonths(d("2027-01-31"), -2))).toBe("2026-11-30");
    expect(isoDay(addMonths(d("2027-11-15"), 14))).toBe("2029-01-15");
  });

  it("shows six whole weeks from either day", () => {
    for (let month = 1; month <= 12; month++) {
      for (const [start, weekday] of [["monday", "Monday"], ["sunday", "Sunday"]] as const) {
        const days = monthDays({ year: 2027, month, day: 20 }, start);
        expect(days).toHaveLength(42);
        expect(longDayLabel(days[0]).split(",")[0]).toBe(weekday);
        expect(days.slice(0, 7).some((day) => day.month === month && day.day === 1)).toBe(true);
      }
    }
    // February 2027 starts on a Monday and has four weeks.
    expect(isoDay(monthDays(d("2027-02-10"), "monday")[0])).toBe("2027-02-01");
    expect(isoDay(monthDays(d("2027-02-10"), "sunday")[0])).toBe("2027-01-31");
    expect([weekdayNames("monday")[0], weekdayNames("monday")[6], weekdayNames("sunday")[0]]).toEqual(["Monday", "Sunday", "Sunday"]);
  });

  it("follows the language for the first day of the week", () => {
    expect([systemWeekStart("en-US"), systemWeekStart("en-GB"), systemWeekStart("el"), systemWeekStart("not a language")]).toEqual(["sunday", "monday", "monday", "monday"]);
  });

  it("reads the day as it is written", () => {
    for (const [text, time] of [
      ["2027-01-05", null], [" 2027-01-05 ", null], ["2027-01-05T10:30:00", "10:30"], ["2027-01-05 10:30", "10:30"],
      ["2027-01-05T23:30:00Z", "23:30"], ["2027-01-05T00:15:00.123-08:00", "00:15"], ["2027-01-05 23:30 +0200", "23:30"],
    ]) expect(readDate(text), text!).toEqual({ day: { year: 2027, month: 1, day: 5 }, time });
    for (const text of ["05/01/2027", "next Friday", "2027-1-5", "2027-02-30", "2027-01-05T", "2027-01-05 25:00", "2027-01-05 to 2027-01-09", "", null, 20270105, ["2027-01-05"]])
      expect(readDate(text), String(text)).toBeNull();
  });

  it("changes only the day", () => {
    expect(withDay("2027-01-05T10:30:00+02:00", d("2027-12-01"))).toBe("2027-12-01T10:30:00+02:00");
    expect(withDay(" 2027-01-05", d("2027-12-01"))).toBe("2027-12-01");
  });
});
