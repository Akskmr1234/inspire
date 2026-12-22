import { describe, expect, it } from 'vitest';
import { cardWidths, type GridCard } from '@/lib/dashboardGrid';

/*
  The dashboard the firm starts with - eleven figures, a chart at three quarters and a
  list at a half - ended three of its five rows in a hole.
*/
const figure: GridCard = { span: 1, figure: true };
const chart = (span: number): GridCard => ({ span, figure: false });
const figures = (count: number): GridCard[] =>
  Array.from({ length: count }, () => figure);
const wide = (cards: readonly GridCard[]): number[] =>
  cardWidths(cards).map((width) => width.wide);
const narrow = (cards: readonly GridCard[]): number[] =>
  cardWidths(cards).map((width) => width.narrow);

/** Lays the widths out row by row, as a grid of so many columns would. */
function rows(widths: readonly number[], columns: number): number[] {
  const totals: number[] = [];
  let used = columns;
  for (const width of widths) {
    if (used + width > columns) {
      totals.push(0);
      used = 0;
    }
    used += width;
    totals[totals.length - 1] = used;
  }
  return totals;
}

describe('the width of a card on the dashboard', () => {
  it('leaves full rows as they were arranged', () => {
    expect(wide(figures(4))).toEqual([3, 3, 3, 3]);
    expect(wide([chart(2), chart(2)])).toEqual([6, 6]);
    expect(wide([figure, chart(3)])).toEqual([3, 9]);
  });

  it('shares out what a short row has left', () => {
    expect(wide(figures(11)).slice(8)).toEqual([4, 4, 4]);
    expect(wide([chart(3)])).toEqual([12]);
    expect(wide([chart(2)])).toEqual([12]);
    expect(wide([figure, chart(2)])).toEqual([4, 8]);
  });

  it('gives a figure left on its own one from the row above', () => {
    expect(wide(figures(5))).toEqual([4, 4, 4, 6, 6]);
    expect(wide(figures(9))).toEqual([3, 3, 3, 3, 4, 4, 4, 6, 6]);
    // Nothing to take: the row above is a chart.
    expect(wide([chart(4), figure])).toEqual([12, 12]);
  });

  it('never leaves a hole, however the cards are arranged', () => {
    const widths = [1, 2, 3, 4];
    for (const a of widths)
      for (const b of widths)
        for (const c of widths)
          for (const d of widths)
            for (const e of widths) {
              const cards = [a, b, c, d, e].map((span) => ({ span, figure: span === 1 }));
              expect(rows(wide(cards), 12).every((total) => total === 12)).toBe(true);
              expect(rows(narrow(cards), 2).every((total) => total === 2)).toBe(true);
            }
  });

  it('puts figures two across on a narrow screen, and an odd one over both', () => {
    expect(narrow(figures(4))).toEqual([1, 1, 1, 1]);
    expect(narrow([...figures(3), chart(3), figure])).toEqual([1, 1, 2, 2, 2]);
  });

  it('reads a width outside the range as the nearest one inside it', () => {
    expect(wide([chart(9)])).toEqual([12]);
    expect(wide([{ span: 0, figure: true }, chart(3)])).toEqual([3, 9]);
  });
});
