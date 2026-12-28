import type { ColumnAt } from "@/lib/board";

export interface BoardIds {
  /** `c:<n>` for each column. */
  columns: string[];
  /** `k:<n>` for each card, column by column. */
  cards: string[][];
}

export interface Identified {
  columns: ColumnAt[];
  ids: BoardIds;
}

/**
 * Name the columns and cards so that each keeps its name while the file changes
 * under it: moved cards are found by their text, edited ones by their place.
 * Markdown has no ids, and Glade writes none.
 */
export function identify(previous: Identified | null, columns: ColumnAt[], next: () => number): Identified {
  const before = previous?.columns ?? [];
  const claimed = new Set<string>();
  const claim = (id: string | undefined) => {
    if (!id || claimed.has(id)) return null;
    claimed.add(id);
    return id;
  };

  const columnIds: (string | null)[] = columns.map(() => null);
  columns.forEach((column, i) => {
    const same = before[i]?.name === column.name ? i : before.findIndex((c, j) => c.name === column.name && !claimed.has(previous!.ids.columns[j]));
    if (same >= 0) columnIds[i] = claim(previous?.ids.columns[same]);
  });
  // What is left in the same place was renamed.
  columns.forEach((_, i) => {
    columnIds[i] ??= claim(previous?.ids.columns[i]) ?? `c:${next()}`;
  });

  const old = before.flatMap((column, i) => column.cards.map((card, j) => ({
    id: previous!.ids.cards[i][j],
    column: previous!.ids.columns[i],
    place: j,
    text: card.text,
  })));
  const cardIds: (string | null)[][] = columns.map((column) => column.cards.map(() => null));
  const match = (found: (card: (typeof old)[number], column: string, place: number, text: string) => boolean) => {
    columns.forEach((column, i) => column.cards.forEach((card, j) => {
      cardIds[i][j] ??= claim(old.find((o) => !claimed.has(o.id) && found(o, columnIds[i]!, j, card.text))?.id);
    }));
  };
  match((o, column, place, text) => o.column === column && o.place === place && o.text === text);
  match((o, column, _, text) => o.column === column && o.text === text);
  match((o, _, __, text) => o.text === text);
  match((o, column, place) => o.column === column && o.place === place);

  return {
    columns,
    ids: {
      columns: columnIds as string[],
      cards: cardIds.map((column) => column.map((id) => id ?? `k:${next()}`)),
    },
  };
}
