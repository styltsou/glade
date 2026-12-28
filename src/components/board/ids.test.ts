import { describe, expect, it } from "vitest";
import { applyBoardAction, parseBoard, type BoardAction } from "@/lib/board";
import { identify, type Identified } from "./ids";

const source = "\n## Todo\n\n- [ ] A\n- [ ] B\n- [ ] A\n\n## Done\n\n**Complete**\n- [x] C\n";

let count = 0;
const read = (body: string, previous: Identified | null = null) => {
  const parsed = parseBoard(body);
  if (!parsed.ok) throw new Error(parsed.reason);
  return identify(previous, parsed.board.columns, () => count++);
};
/** Ids before and after an action. */
const after = (action: BoardAction) => {
  const first = read(source);
  const changed = applyBoardAction(source, action);
  if (!changed.ok) throw new Error(changed.reason);
  return { first: first.ids, then: read(changed.body, first).ids };
};

describe("names for what is on a board", () => {
  it("are different even for cards with the same text, and stay on a second reading", () => {
    const first = read(source);
    expect(new Set([...first.ids.columns, ...first.ids.cards.flat()]).size).toBe(6);
    expect(read(source, first).ids).toEqual(first.ids);
  });

  it("go with a card that moves", () => {
    const { first, then } = after({ type: "moveCard", column: 0, card: 1, toColumn: 1, toCard: 0 });
    expect(then.cards).toEqual([[first.cards[0][0], first.cards[0][2]], [first.cards[0][1], first.cards[1][0]]]);
  });

  it("stay with a card that is edited", () => {
    const edited = after({ type: "editCard", column: 0, card: 1, text: "B2" });
    expect(edited.then).toEqual(edited.first);
  });

  it("are not passed on from a deleted card", () => {
    const { first, then } = after({ type: "deleteCard", column: 0, card: 1 });
    expect(then.cards[0]).toEqual([first.cards[0][0], first.cards[0][2]]);
  });

  it("go with a column that moves or is renamed", () => {
    const moved = after({ type: "moveColumn", column: 0, to: 1 });
    expect(moved.then.columns).toEqual([moved.first.columns[1], moved.first.columns[0]]);
    expect(moved.then.cards).toEqual([moved.first.cards[1], moved.first.cards[0]]);
    const renamed = after({ type: "renameColumn", column: 0, name: "Next" });
    expect(renamed.then).toEqual(renamed.first);
  });
});
