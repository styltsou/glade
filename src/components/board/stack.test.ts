import { expect, it } from "vitest";
import { stackMoves } from "./stack";

/** Makes the moves the way the board does: out of one place, then into the other. */
function after(cards: string[][], carried: string[], toColumn: number, toCard: number) {
  const now = cards.map((column) => [...column]);
  for (const move of stackMoves(cards, carried, toColumn, toCard)) {
    if (move.type !== "moveCard") throw new Error(move.type);
    const [id] = now[move.column].splice(move.card, 1);
    now[move.toColumn].splice(move.toCard, 0, id);
  }
  return now;
}

it("puts cards together in another column, in their order", () => {
  expect(after([["a", "b", "c", "d"], ["x", "y"]], ["a", "c", "d"], 1, 1)).toEqual([["b"], ["x", "a", "c", "d", "y"]]);
  expect(after([["a", "b"], []], ["a", "b"], 1, 0)).toEqual([[], ["a", "b"]]);
});

it("gathers cards in the column some of them are in", () => {
  expect(after([["a", "b", "c", "d", "e"]], ["a", "c", "e"], 0, 1)).toEqual([["b", "a", "c", "e", "d"]]);
  expect(after([["a", "b"], ["x", "y", "z"]], ["b", "x", "z"], 1, 1)).toEqual([["a"], ["y", "b", "x", "z"]]);
  expect(after([["a", "b"], ["x", "y", "z"]], ["b", "x", "z"], 1, 0)).toEqual([["a"], ["b", "x", "z", "y"]]);
});
