/** One card on the dashboard, as its row needs to know it. */
export interface GridCard {
  /** The width it was given: one to four quarters of the screen. */
  readonly span: number;
  /** A single figure, rather than a chart or a list. */
  readonly figure: boolean;
}

/** How wide a card is drawn. */
export interface CardWidth {
  /** Of twelve columns, on a wide screen. */
  readonly wide: number;
  /** Of two columns, on a narrower one. */
  readonly narrow: number;
}

const QUARTERS = 4;

/**
 * How wide each card is drawn, so that no row of the dashboard ends in a hole.
 *
 * The width a card is given is a share of its row, and the row is always filled: eleven
 * figures at a quarter each are rows of four, four and three, the last of them at a third.
 * Left at a quarter they ended in a gap a card wide, a chart at three quarters left
 * another beside it, and a list at a half left the largest of all.
 *
 * A figure left over on a row of its own takes one from the row above for company, since a
 * number four cards wide is mostly empty card.
 */
export function cardWidths(cards: readonly GridCard[]): readonly CardWidth[] {
  const rows: number[][] = [];
  let used = QUARTERS;

  cards.forEach((card, index) => {
    const span = quarters(card);

    if (used + span > QUARTERS) {
      rows.push([]);
      used = 0;
    }

    rows[rows.length - 1]!.push(index);
    used += span;
  });

  for (let row = rows.length - 1; row > 0; row -= 1) {
    const lone = rows[row]!;
    const above = rows[row - 1]!;
    const movable = above.length > 2 && above.every((index) => cards[index]!.figure);

    if (lone.length === 1 && cards[lone[0]!]!.figure && movable) {
      lone.unshift(above.pop()!);
    }
  }

  const wide = new Map<number, number>();

  for (const row of rows) {
    const total = row.reduce((sum, index) => sum + quarters(cards[index]!), 0);
    for (const index of row) wide.set(index, (12 * quarters(cards[index]!)) / total);
  }

  // Two across: a chart takes both, and so does a figure with nobody beside it.
  const narrow = cards.map((card) => (card.figure && quarters(card) === 1 ? 1 : 2));
  let start = 0;

  narrow.forEach((width, index) => {
    if (width === 2) {
      if ((index - start) % 2 === 1) narrow[index - 1] = 2;
      start = index + 1;
    }
  });

  if ((narrow.length - start) % 2 === 1) narrow[narrow.length - 1] = 2;

  return cards.map((_, index) => ({ wide: wide.get(index)!, narrow: narrow[index]! }));
}

function quarters(card: GridCard): number {
  return Math.min(QUARTERS, Math.max(1, Math.round(card.span)));
}
