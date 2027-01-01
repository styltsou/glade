import { expect, it } from "vitest";
import type { VaultEntry } from "@/types";
import { calendarDays, noteDate } from "./calendar";

const note = (path: string, date: string | null = null, name = path.split("/").pop()!.replace(".md", "")): VaultEntry =>
  ({ id: path, name, path, is_dir: false, children: [], modified: null, created_at: null, tags: [], date });
const folder = (path: string, children: VaultEntry[]): VaultEntry => ({ ...note(path), is_dir: true, children });
const settings = { folder: "daily", format: "YYYY-MM-DD", template: "" };

it("lists daily notes by their name and other notes by their date", () => {
  const entries = [
    folder("daily", [note("daily/2027-01-05.md", "2027-01-05"), note("daily/2027-01-06.md", "2027-03-01"), note("daily/ideas.md", "2027-01-05")]),
    note("2027-01-07.md"),
    note("trip.md", "2027-01-05"),
    note("bad.md", "05/01/2027"),
    note("none.md"),
  ];
  const days = calendarDays(entries, settings, "title");
  expect([...days.keys()].sort()).toEqual(["2027-01-05", "2027-01-06"]);
  expect(days.get("2027-01-05")).toMatchObject({ daily: "daily/2027-01-05.md", notes: [{ path: "daily/ideas.md" }, { path: "trip.md" }] });
  // Without settings no note is a daily one, and only its date counts.
  expect([...calendarDays(entries, null, "title").keys()].sort()).toEqual(["2027-01-05", "2027-03-01"]);
});

it("sorts a day by time, then by name as it is shown", () => {
  const entries = [
    note("b.md", "2027-01-05", "Note 10"), note("a.md", "2027-01-05", "note 9"),
    note("c.md", "2027-01-05T14:00", "Call"), note("z.md", "2027-01-05 09:30", "Stand-up"),
  ];
  const labels = (naming: "title" | "filename") => calendarDays(entries, null, naming).get("2027-01-05")!.notes.map((n) => n.label);
  expect(labels("title")).toEqual(["Stand-up", "Call", "note 9", "Note 10"]);
  expect(labels("filename")).toEqual(["z.md", "c.md", "a.md", "b.md"]);
});

it("takes a loaded note's date as the file tree has it", () => {
  const of = (value: unknown) => noteDate({ properties: { status: "ok", yaml: "", entries: [{ key: "date", value, raw: "", editable: true }] } });
  expect([of("2027-01-05"), of(2027), of(""), of(null), of(["2027-01-05"]), noteDate({})]).toEqual(["2027-01-05", "2027", null, null, null, null]);
});
