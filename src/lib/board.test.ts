import { describe, expect, it } from "vitest";
import { applyBoardAction, NEW_BOARD_BODY, parseBoard, type BoardAction } from "./board";

/** As the Obsidian Kanban plugin saves a board. */
const SAVED = `
## Todo

- [ ] Image captions
- [ ] Export to PDF
    Needs a page size setting


## Doing

- [ ] Kanban boards, see [[specs/kanban-boards]] ^abc123


## Done

**Complete**
- [x] Image grids


***

## Archive

- [x] Wiki links

%% kanban:settings
\`\`\`
{"kanban-plugin":"board"}
\`\`\`
%%
`;

const read = (body: string) => {
  const result = parseBoard(body);
  if (!result.ok) throw new Error(result.reason);
  return result.board;
};

const shape = (body: string) => read(body).columns.map((c) => [c.name, ...c.cards.map((card) => `${card.check ?? "-"} ${card.text}`)]);

const run = (body: string, ...actions: BoardAction[]) =>
  actions.reduce((current, action) => {
    const result = applyBoardAction(current, action);
    if (!result.ok) throw new Error(`${action.type}: ${result.reason}`);
    return result.body;
  }, body);

describe("reading a board", () => {
  it("reads a board the plugin saved", () => {
    const board = read(SAVED);
    expect(board.columns.map((c) => [c.name, c.done])).toEqual([["Todo", false], ["Doing", false], ["Done", true]]);
    expect(board.columns[0].cards[1].text).toBe("Export to PDF\nNeeds a page size setting");
    expect(board.columns[1].cards[0]).toMatchObject({ text: "Kanban boards, see [[specs/kanban-boards]]", blockId: "abc123" });
  });

  it("reads a new board, and a translated done marker", () => {
    expect(shape(NEW_BOARD_BODY)).toEqual([["Todo"], ["Doing"], ["Done"]]);
    expect(read("## Fertig\n\n**Fertiggestellt**\n- [ ] a\n").columns[0].done).toBe(true);
    expect(read("# Sprint\n\n## Todo\n").title).toBe("Sprint");
  });

  it.each([
    ["Intro\n\n## A\n", "text before the first column on line 1"],
    ["## A\n\n- [ ] a\n\nNotes\n\n## B\n", "text between cards and columns on line 5"],
    ["- a\n\n## A\n", "a list before the first column"],
    ["## A\n\n- a\n* b\n", "a second list in a column"],
    ["## A\n\n1. a\n", "a numbered list"],
    ["## A\n\n### B\n", "a level 3 heading"],
    ["## A\n\n# B\n", "a level 1 heading"],
    ["## A\n\n<!-- note -->\n", "a comment or HTML"],
    ["## A\n\n- a\n\n[x]: http://example.com\n", "a link definition on line 5"],
    ["## A\n\n***\n", "a divider"],
    ["## A\n\n```\ncode\n```\n", "a code block"],
  ])("does not show %j as a board", (body, reason) => {
    const result = parseBoard(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain(reason);
  });
});

describe.each([
  ["LF", "\n"],
  ["CRLF", "\r\n"],
])("editing a board with %s line endings", (_name, eol) => {
  const source = SAVED.replace(/\n/g, eol);
  const unix = (body: string) => {
    if (eol === "\r\n") expect(body.replace(/\r\n/g, "")).not.toContain("\n");
    return body.replace(/\r\n/g, "\n");
  };

  it("changes one character to tick a checklist item, wherever it is in the card", () => {
    const board = ["## A", "", "- [ ] Release", "      - [ ] write   ", "    - [x] tag ^id1", "- - [ ] first line", "- [ ]", "    - [ ] below an empty bullet", ""].join(eol);
    const ticked = run(board, { type: "toggleTask", column: 0, card: 0, line: 1 });
    expect(ticked).toBe(board.replace("- [ ] write", "- [x] write"));
    expect(run(ticked, { type: "toggleTask", column: 0, card: 0, line: 1 })).toBe(board);
    expect(run(board, { type: "toggleTask", column: 0, card: 1, line: 0 })).toBe(board.replace("- - [ ] first", "- - [x] first"));
    expect(run(board, { type: "toggleTask", column: 0, card: 2, line: 0 })).toBe(board.replace("- [ ] below", "- [x] below"));
    // Not a checklist line.
    expect(run(board, { type: "toggleTask", column: 0, card: 0, line: 0 })).toBe(board);
  });

  it("changes only a card's lines to edit it, keeping its block id", () => {
    const next = run(source, { type: "editCard", column: 1, card: 0, text: "Boards\nfirst version" });
    expect(unix(next)).toBe(SAVED.replace("- [ ] Kanban boards, see [[specs/kanban-boards]] ^abc123", "- [ ] Boards ^abc123\n    first version"));
  });

  it("moves a card there and back to the same file", () => {
    const moved = run(source, { type: "moveCard", column: 0, card: 1, toColumn: 2, toCard: 0 });
    expect(shape(moved)[2]).toEqual(["Done", "x Export to PDF\nNeeds a page size setting", "x Image grids"]);
    expect(unix(run(moved, { type: "moveCard", column: 2, card: 0, toColumn: 0, toCard: 1 }))).toBe(SAVED);
  });

  it("moves the only card of a column there and back", () => {
    const moved = run(source, { type: "moveCard", column: 1, card: 0, toColumn: 0, toCard: 2 });
    expect(shape(moved)[1]).toEqual(["Doing"]);
    expect(unix(run(moved, { type: "moveCard", column: 0, card: 2, toColumn: 1, toCard: 0 }))).toBe(SAVED);
  });

  it("keeps the archive and settings through every action", () => {
    const tail = SAVED.slice(SAVED.indexOf("***")).trimEnd();
    const next = run(
      source,
      { type: "addColumn", name: "Later" },
      { type: "addCard", column: 3, text: "Someday" },
      { type: "moveColumn", column: 3, to: 0 },
      { type: "renameColumn", column: 0, name: "Icebox" },
      { type: "deleteCard", column: 1, card: 0 },
      { type: "deleteColumn", column: 3 },
    );
    expect(unix(next).trimEnd().endsWith(tail)).toBe(true);
    expect(shape(next).map((column) => column[0])).toEqual(["Icebox", "Todo", "Doing"]);
  });

  it("moves a column and back to the same file", () => {
    const moved = run(source, { type: "moveColumn", column: 2, to: 0 });
    expect(shape(moved).map((column) => column[0])).toEqual(["Done", "Todo", "Doing"]);
    expect(unix(run(moved, { type: "moveColumn", column: 0, to: 2 }))).toBe(SAVED);
  });
});

describe("adding and removing", () => {
  it("fills a new board", () => {
    const next = run(NEW_BOARD_BODY, { type: "addCard", column: 0, text: "One" }, { type: "addCard", column: 0, text: "Two" }, { type: "addCard", column: 2, text: "Old" });
    expect(next).toBe("\n## Todo\n\n- [ ] One\n- [ ] Two\n\n## Doing\n\n## Done\n\n**Complete**\n- [x] Old\n");
    expect(run(next, { type: "deleteCard", column: 2, card: 0 }, { type: "deleteCard", column: 0, card: 1 }, { type: "deleteCard", column: 0, card: 0 })).toBe(NEW_BOARD_BODY);
  });

  it("keeps a missing final newline missing", () => {
    expect(run("## A", { type: "addCard", column: 0, text: "a" })).toBe("## A\n\n- [ ] a");
    expect(run("## A\n\n- [ ] a", { type: "addCard", column: 0, text: "b" })).toBe("## A\n\n- [ ] a\n- [ ] b");
    expect(run("## A\n\n- [ ] a", { type: "addColumn", name: "B" })).toBe("## A\n\n- [ ] a\n\n## B");
  });

  it("starts a board that has no columns", () => {
    expect(run("\n", { type: "addColumn", name: "Todo" })).toBe("\n## Todo\n");
    expect(run("", { type: "addColumn", name: "Todo" })).toBe("## Todo\n");
  });

  it("gives a moved card the bullet of the list it joins", () => {
    const next = run("## A\n\n* [ ] a\n\n## B\n\n- [ ] b\n", { type: "moveCard", column: 0, card: 0, toColumn: 1, toCard: 0 });
    expect(next).toContain("## B\n\n- [ ] a\n- [ ] b\n");
  });

  it("gives a card without a checkbox one when it joins a done column", () => {
    expect(shape(run("## A\n\n- a\n\n## B\n\n**Complete**\n", { type: "moveCard", column: 0, card: 0, toColumn: 1, toCard: 0 }))[1]).toEqual(["B", "x a"]);
  });

  it("writes text that looks like Markdown inside its card", () => {
    for (const text of ["# not a column", "a\n## nor this\n- nested", "[[link]] and `code`", "x\n\ny"]) {
      const next = run(NEW_BOARD_BODY, { type: "addCard", column: 0, text });
      expect(read(next).columns.map((c) => c.cards.length)).toEqual([1, 0, 0]);
      expect(read(next).columns[0].cards[0].text).toBe(text);
    }
  });

  it("turns down what the file would read differently", () => {
    expect(applyBoardAction(NEW_BOARD_BODY, { type: "renameColumn", column: 0, name: "C #" }).ok).toBe(false);
  });

  it("changes nothing for an empty card or an unchanged one", () => {
    expect(run(SAVED, { type: "addCard", column: 0, text: "  \n " }, { type: "editCard", column: 0, card: 0, text: "Image captions " })).toBe(SAVED);
  });
});
