import { describe, expect, it } from "vitest";
import type { DailyNotesInfo, VaultEntry } from "@/types";
import { DATE_FORMATS, dailyNotes, dailyPath, dailySettings, dayOfPath, formatError, formatExample, isSetUp, nearestDaily, ownValues, pathError, suggestedSettings, templatePath } from "./dailyNotes";

const none = { folder: null, format: null, template: null };
const info = (own: Partial<DailyNotesInfo["own"]>, obsidian: Partial<DailyNotesInfo["own"]> = {}, obsidian_folder = false): DailyNotesInfo =>
  ({ own: { ...none, ...own }, obsidian: { ...none, ...obsidian }, obsidian_folder });

const file = (path: string): VaultEntry => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [] });
const folder = (path: string, children: VaultEntry[]): VaultEntry => ({ ...file(path), is_dir: true, children });

describe("settings", () => {
  it("takes Glade's value, then Obsidian's, then the default, each by itself", () => {
    expect(dailySettings(info({ folder: "mine" }, { folder: "theirs", format: "DD-MM-YYYY" }))).toEqual({ folder: "mine", format: "DD-MM-YYYY", template: "" });
    expect(dailySettings(info({}))).toEqual({ folder: "", format: "YYYY-MM-DD", template: "" });
    // The root folder and no template are answers too.
    expect(dailySettings(info({ folder: "", template: "" }, { folder: "theirs", template: "t" }))).toEqual({ folder: "", format: "YYYY-MM-DD", template: "" });
    // An emptied format is not.
    expect(dailySettings(info({ format: " " }, { format: "" })).format).toBe("YYYY-MM-DD");
    expect(dailySettings(info({ folder: "/a/b/" })).folder).toBe("a/b");
  });

  it("suggests a folder of its own, except where Obsidian would use the root", () => {
    expect(isSetUp(info({}))).toBe(false);
    expect(suggestedSettings(info({})).folder).toBe("daily");
    expect(suggestedSettings(info({}, {}, true)).folder).toBe("");
    expect(isSetUp(info({ folder: "" }))).toBe(true);
    expect(suggestedSettings(info({}, { format: "YYYYMMDD" }, true))).toEqual({ folder: "", format: "YYYYMMDD", template: "" });
  });

  it("keeps following Obsidian where its value was left as it is", () => {
    const from = info({}, { folder: "journal", format: "YYYY-ww" });
    expect(ownValues(from, { folder: "journal", format: "YYYY-MM-DD", template: "" })).toEqual({ folder: null, format: "YYYY-MM-DD", template: "" });
    // The first time, the answer is remembered, even if it was the suggestion.
    expect(ownValues(info({}), suggestedSettings(info({})))).toEqual({ folder: "daily", format: "YYYY-MM-DD", template: "" });
  });

  it("keeps folders and templates inside the open folder and in sight", () => {
    for (const path of ["../x", "a/../../x", "C:/x", "a\\b", ".hidden", "a/.b"]) expect(pathError(path), path).not.toBeNull();
    for (const path of ["", "journal", "/journal/", "a b/ü"]) expect(pathError(path), path).toBeNull();
  });

  it("finds a template written without its extension, as Obsidian does", () => {
    expect(templatePath("templates/day")).toBe("templates/day.md");
    expect(templatePath("templates/v1.2")).toBe("templates/v1.2.md");
    expect(templatePath("templates/day.md")).toBe("templates/day.md");
  });
});

describe("which notes are daily notes", () => {
  const settings = { folder: "journal", format: "YYYY/YYYY-MM-DD", template: "" };
  const at = (d: number) => ({ year: 2027, month: 1, day: d });

  it("goes by the path, both ways", () => {
    expect(dailyPath(settings, at(5))).toBe("journal/2027/2027-01-05.md");
    expect(dayOfPath(settings, "journal/2027/2027-01-05.md")).toEqual(at(5));
    for (const path of ["2027/2027-01-05.md", "journal/2027-01-05.md", "journal/2027/2027-01-05.pdf", "journal/2027/2027-01-05.MD", "journals/2027/2027-01-05.md"]) {
      expect(dayOfPath(settings, path), path).toBeNull();
    }
    expect(dailyPath({ ...settings, format: "ww" }, at(5))).toBeNull();
    expect(dayOfPath({ ...settings, format: "ww" }, "journal/ww.md")).toBeNull();
  });

  const entries = [
    file("2027-01-01.md"),
    folder("journal", [
      file("journal/plans.md"),
      folder("journal/2027", [file("journal/2027/2027-01-09.md"), file("journal/2027/2027-01-02.md"), file("journal/2027/2027-01-05.md")]),
      folder("journal/2026", [file("journal/2026/2026-12-31.md")]),
    ]),
  ];

  it("goes to the nearest ones that exist, across the turn of the year", () => {
    const near = (path: string, direction: "previous" | "next") => nearestDaily(entries, settings, path, direction);
    expect(near("journal/2027/2027-01-05.md", "next")).toBe("journal/2027/2027-01-09.md");
    expect(near("journal/2027/2027-01-02.md", "previous")).toBe("journal/2026/2026-12-31.md");
    expect(near("journal/2027/2027-01-09.md", "next")).toBeNull();
    expect(near("journal/plans.md", "next")).toBeNull();
    // Also from one that isn't listed yet.
    expect(near("journal/2027/2027-01-04.md", "next")).toBe("journal/2027/2027-01-05.md");
  });

  it("counts again once the files or settings change", () => {
    expect(dailyNotes(entries, settings)).toHaveLength(4);
    expect(dailyNotes(entries, { ...settings, folder: "", format: "YYYY-MM-DD" })).toHaveLength(1);
    expect(dailyNotes([...entries], settings)).toHaveLength(4);
    expect(dailyNotes([], settings)).toHaveLength(0);
  });
});

it("offers only formats that work, each once", () => {
  const formats = DATE_FORMATS.flatMap((group) => group.formats);
  expect(formats.filter((format) => formatError(format))).toEqual([]);
  expect(new Set(formats.map((format) => formatExample(format, { year: 2027, month: 1, day: 5 }))).size).toBe(formats.length);
});
