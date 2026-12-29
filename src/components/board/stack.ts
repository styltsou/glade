import type { BoardAction } from "@/lib/board";

/**
 * The moves that put the carried cards together, in the order given, in a column.
 * `toCard` is the place of the first among the cards that stay. Each move counts
 * from where the one before it left the board.
 */
export function stackMoves(cards: string[][], carried: string[], toColumn: number, toCard: number): BoardAction[] {
  const now = cards.map((column) => [...column]);
  const next = now[toColumn].filter((id) => !carried.includes(id))[toCard];
  return carried.map((id, i) => {
    const column = now.findIndex((ids) => ids.includes(id));
    const card = now[column].indexOf(id);
    now[column].splice(card, 1);
    const target = now[toColumn];
    const at = i > 0 ? target.indexOf(carried[i - 1]) + 1 : next === undefined ? target.length : target.indexOf(next);
    target.splice(at, 0, id);
    return { type: "moveCard", column, card, toColumn, toCard: at };
  });
}
