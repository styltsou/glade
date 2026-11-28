import { describe, expect, it } from "vitest";
import { applyPairs, matchNote, parseEdits } from "./assistantEdits";

const answer = `Removed the two checked items.

<glade-edit note="Groceries">
<<<<<<< SEARCH
- [x] Milk
=======
>>>>>>> REPLACE
<<<<<<< SEARCH
- [x] Eggs
=======
>>>>>>> REPLACE
</glade-edit>`;

describe("parseEdits", () => {
  it("separates the summary from the edit blocks", () => {
    const { display, edits, editing } = parseEdits(answer);
    expect(display).toBe("Removed the two checked items.");
    expect(editing).toBeNull();
    expect(edits).toEqual([{ note: "Groceries", pairs: [{ search: "- [x] Milk", replace: "" }, { search: "- [x] Eggs", replace: "" }] }]);
  });

  it("hides a block that is still streaming and names its note", () => {
    const { display, edits, editing } = parseEdits('Done.\n\n<glade-edit note="Groceries">\n<<<<<<< SEARCH\n- [x] Mi');
    expect(display).toBe("Done.");
    expect(edits).toEqual([]);
    expect(editing).toBe("Groceries");
  });

  it("leaves an ordinary answer alone", () => {
    expect(parseEdits("Just an answer.")).toEqual({ display: "Just an answer.", edits: [], editing: null });
  });
});

describe("applyPairs", () => {
  const note = "# Groceries\n\n- [x] Milk\n- [ ] Bread\n- [x] Eggs\n";

  it("deletes whole lines without leaving gaps", () => {
    const result = applyPairs(note, [{ search: "- [x] Milk", replace: "" }, { search: "- [x] Eggs", replace: "" }]);
    expect(result).toEqual({ ok: true, result: "# Groceries\n\n- [ ] Bread\n" });
  });

  it("replaces text in place", () => {
    expect(applyPairs(note, [{ search: "- [ ] Bread", replace: "- [ ] Sourdough bread" }])).toEqual({ ok: true, result: "# Groceries\n\n- [x] Milk\n- [ ] Sourdough bread\n- [x] Eggs\n" });
  });

  it("tolerates trailing spaces and other line endings", () => {
    const crlf = "Intro  \r\nSecond line\r\nEnd\r\n";
    expect(applyPairs(crlf, [{ search: "Intro\nSecond line", replace: "New" }])).toEqual({ ok: true, result: "New\r\nEnd\r\n" });
  });

  it("changes nothing when a pair cannot be placed", () => {
    expect(applyPairs(note, [{ search: "- [x] Milk", replace: "" }, { search: "- [x] Butter", replace: "" }])).toEqual({ ok: false, error: "the text to change was not found in the note" });
    expect(applyPairs("a\na\n", [{ search: "a", replace: "b" }])).toEqual({ ok: false, error: "the text to change appears more than once" });
  });
});

describe("matchNote", () => {
  const notes = [{ path: "lists/groceries.md", title: "Groceries" }, { path: "ideas.md", title: "Ideas" }];
  it("finds a note by title or path", () => {
    expect(matchNote("groceries", notes)?.path).toBe("lists/groceries.md");
    expect(matchNote("ideas.md", notes)?.title).toBe("Ideas");
    expect(matchNote("lists/groceries", notes)?.title).toBe("Groceries");
    expect(matchNote("Unknown", notes)).toBeUndefined();
  });
});
