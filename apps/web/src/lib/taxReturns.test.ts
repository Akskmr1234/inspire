import { describe, expect, it } from 'vitest';
import { headName, taxHeads } from './taxReturns';

const line = (
  ...components: readonly (readonly [number, number, number])[]
): {
  components: { component: number; percentage: number; amount: number }[];
} => ({
  components: components.map(([component, percentage, amount]) => ({
    component,
    percentage,
    amount,
  })),
});

describe('the heads a document charged', () => {
  it('are added up by head and rate, the lower rate first', () => {
    const heads = taxHeads([
      line([2, 9, 18], [3, 9, 18]),
      line([3, 2.5, 0.1], [2, 2.5, 0.1]),
      line([2, 2.5, 0.2], [3, 2.5, 0.2]),
      line([2, 9, 1.8], [3, 9, 1.8]),
    ]);

    expect(heads.map((head) => [headName(head), head.amount])).toEqual([
      ['CGST 2.5%', 0.3],
      ['SGST 2.5%', 0.3],
      ['CGST 9%', 19.8],
      ['SGST 9%', 19.8],
    ]);
  });

  it('are none where it is all VAT, or comes to nothing', () => {
    expect(taxHeads([line([1, 5, 10])])).toEqual([]);
    expect(taxHeads([line([2, 0, 0], [3, 0, 0]), line()])).toEqual([]);
  });
});
