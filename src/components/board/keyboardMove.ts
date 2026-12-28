/** Where an arrow key takes what is carried. Drop targets are `c:<column>` and `k:<column>:<card>`. */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Step {
  id: string;
  x: number;
  y: number;
}

const GAP = 8;
const HEADER = 40;

export function keyboardStep(key: string, activeId: string, at: Box, boxes: Iterable<[string, Box]>): Step | null {
  const all = [...boxes];
  const columns = all.filter(([id]) => id.startsWith("c:")).sort((a, b) => a[1].left - b[1].left);
  const sideways = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
  const to = ([id, box]: [string, Box]): Step => ({ id, x: box.left, y: box.top });

  if (activeId.startsWith("c:")) {
    if (!sideways) return null;
    const beside = columns.filter(([, box]) => (box.left - at.left) * sideways > 1);
    const next = sideways < 0 ? beside[beside.length - 1] : beside[0];
    return next ? to(next) : null;
  }

  const middle = at.left + at.width / 2;
  const current = columns.findIndex(([, box]) => middle >= box.left && middle <= box.left + box.width);
  if (current < 0) return null;
  const cardsIn = ([, column]: [string, Box]) => all
    .filter(([id, box]) => {
      const x = box.left + box.width / 2;
      return id.startsWith("k:") && x >= column.left && x <= column.left + column.width;
    })
    .sort((a, b) => a[1].top - b[1].top);

  if (sideways) {
    const column = columns[current + sideways];
    if (!column) return null;
    const cards = cardsIn(column);
    // Before the card at this height, else at the column's end.
    const beside = cards.find(([, box]) => box.top + box.height / 2 > at.top);
    if (beside) return to(beside);
    const last = cards[cards.length - 1]?.[1];
    return {
      id: column[0],
      x: last?.left ?? column[1].left + GAP,
      y: last ? last.top + last.height + GAP : column[1].top + HEADER,
    };
  }

  if (key !== "ArrowUp" && key !== "ArrowDown") return null;
  const down = key === "ArrowDown";
  const cards = cardsIn(columns[current]).filter(([, box]) => (down ? box.top > at.top + 1 : box.top < at.top - 1));
  const next = down ? cards[0] : cards[cards.length - 1];
  return next ? to(next) : null;
}
