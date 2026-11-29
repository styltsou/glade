import { describe, expect, it } from "vitest";
import { applyPairs, approvalKind, completedPairs, matchNote, parseEdits } from "./assistantEdits";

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
    expect(parseEdits("Just an answer.")).toEqual({ display: "Just an answer.", edits: [], renames: [], actions: [], editing: null });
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

  it("requires a path when two attached notes have the same title", () => {
    const duplicates = [{ path: "a/draft.md", title: "Draft" }, { path: "b/draft.md", title: "Draft" }];
    expect(matchNote("Draft", duplicates)).toBeUndefined();
    expect(matchNote("b/draft.md", duplicates)).toBe(duplicates[1]);
  });
});

describe("renames", () => {
  it("reads title, file and folder renames and keeps them out of the chat", () => {
    const { display, renames } = parseEdits('Renamed things.\n<glade-rename note="Groceries" title="Weekly groceries" />\n<glade-rename file="lists/groceries.md" name="weekly-groceries" />\n<glade-rename folder="lists" name="Shopping" />');
    expect(display).toBe("Renamed things.");
    expect(renames).toEqual([
      { target: "title", from: "Groceries", to: "Weekly groceries" },
      { target: "file", from: "lists/groceries.md", to: "weekly-groceries" },
      { target: "folder", from: "lists", to: "Shopping" },
    ]);
  });

  it("ignores a rename with a missing name", () => {
    expect(parseEdits('<glade-rename note="Groceries" />').renames).toEqual([]);
  });

  it("handles quoted names, ampersands and greater-than signs in attributes", () => {
    const text = '<glade-rename note="A &quot;draft&quot; &amp; more" title="B > A" />';
    expect(parseEdits(text).renames).toEqual([{ target: "title", from: 'A "draft" & more', to: "B > A" }]);
    const block = '<glade-edit note="A &quot;draft&quot;">\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n</glade-edit>';
    expect(parseEdits(block).edits[0].note).toBe('A "draft"');
    expect(completedPairs(block)[0].note).toBe('A "draft"');
  });
});

describe("completedPairs", () => {
  it("does not apply a later note's pair to an earlier unclosed block", () => {
    const malformed = '<glade-edit note="Groceries">\n<<<<<<< SEARCH\nunfinished\n<glade-edit note="Ideas">\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE\n</glade-edit>';
    expect(completedPairs(malformed)).toEqual([{ key: "1:0", note: "Ideas", pair: { search: "old", replace: "new" } }]);
  });
  it("finds pairs as soon as each is finished, even in a block still streaming", () => {
    const partial = '<glade-edit note="Groceries">\n<<<<<<< SEARCH\n- [x] Milk\n=======\n>>>>>>> REPLACE\n<<<<<<< SEARCH\n- [x] Eg';
    expect(completedPairs(partial)).toEqual([{ key: "0:0", note: "Groceries", pair: { search: "- [x] Milk", replace: "" } }]);
    const more = partial + 'gs\n=======\n>>>>>>> REPLACE\n</glade-edit>\n<glade-edit note="Ideas">\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE';
    expect(completedPairs(more).map((p) => p.key)).toEqual(["0:0", "0:1", "1:0"]);
  });
});

describe("moves and deletes", () => {
  it("reads every file action in the order the answer gives them", () => {
    const { display, actions } = parseEdits('Tidying up.\n<glade-move file="inbox/plan.md" to="projects/" />\n<glade-rename note="Plan" title="Launch plan" />\n<glade-delete folder="old drafts/" />\n<glade-move folder="archive" to="" />');
    expect(display).toBe("Tidying up.");
    expect(actions).toEqual([
      { kind: "move", target: "file", from: "inbox/plan.md", into: "projects" },
      { kind: "rename", target: "title", from: "Plan", to: "Launch plan" },
      { kind: "delete", target: "folder", path: "old drafts" },
      { kind: "move", target: "folder", from: "archive", into: "" },
    ]);
  });

  it("asks before file and folder renames, moves and deletes, but not title changes", () => {
    const { actions } = parseEdits('<glade-rename note="A" title="B" /><glade-rename file="a.md" name="b" /><glade-move file="a.md" to="x" /><glade-delete file="a.md" />');
    expect(actions.map(approvalKind)).toEqual([null, "rename", "move", "delete"]);
  });

  it("skips a move without a destination", () => {
    expect(parseEdits('<glade-move file="a.md" />').actions).toEqual([]);
  });
});
