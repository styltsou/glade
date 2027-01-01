import { describe, expect, it } from "vitest";
import { dayOf, formatMoment, isRealDay, parseDayFormat, type Day } from "./calendarDates";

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
