import { describe, expect, it } from 'vitest';
import { shareAmount, shareOut } from '@/lib/batches';
import type { BatchStockRow } from '@/lib/stock';

const batch = (
  batchNumber: string,
  quantity: number,
  daysToExpiry: number | null = null,
): BatchStockRow =>
  ({
    batchId: `id-${batchNumber}`,
    batchNumber,
    quantity,
    daysToExpiry,
    expiresOn: null,
  }) as BatchStockRow;

const taken = (
  shares: ReturnType<typeof shareOut>,
): readonly (readonly [string, number])[] | null =>
  shares && shares.map((share) => [share.batchNumber, share.quantity] as const);

describe('sharing a quantity out over batches', () => {
  it('takes the first on the list and spills into the next', () => {
    const batches = [batch('A001', 3), batch('A002', 10)];

    expect(taken(shareOut({ batches, quantity: 2 }))).toEqual([['A001', 2]]);
    expect(taken(shareOut({ batches, quantity: 5 }))).toEqual([
      ['A001', 3],
      ['A002', 2],
    ]);
  });

  it('passes over a batch that has expired, and takes one that expires today', () => {
    const batches = [batch('OLD', 9, -1), batch('TODAY', 1, 0), batch('NEW', 9, 90)];

    expect(taken(shareOut({ batches, quantity: 3 }))).toEqual([
      ['TODAY', 1],
      ['NEW', 2],
    ]);
  });

  it('starts from the batch asked for', () => {
    const batches = [batch('A001', 3), batch('A002', 4)];

    expect(taken(shareOut({ batches, quantity: 5, preferred: 'A002' }))).toEqual([
      ['A002', 4],
      ['A001', 1],
    ]);
  });

  it('takes named units out of the batches they are in, and fills up from the rest', () => {
    const batches = [batch('A001', 2), batch('A002', 5)];
    const shares = shareOut({
      batches,
      quantity: 4,
      serials: [
        { number: 'SN-1', batchNumber: 'A002' },
        { number: 'SN-2', batchNumber: 'A002' },
      ],
    });

    expect(taken(shares)).toEqual([
      ['A001', 2],
      ['A002', 2],
    ]);
    expect(shares?.[1]?.serialNumbers).toEqual(['SN-1', 'SN-2']);
  });

  it('gives no answer when the batches do not hold enough', () => {
    expect(shareOut({ batches: [batch('A001', 3)], quantity: 4 })).toBeNull();
    expect(
      shareOut({
        batches: [batch('A001', 3)],
        quantity: 1,
        serials: [{ number: 'SN-9', batchNumber: 'GONE' }],
      }),
    ).toBeNull();
  });

  it('divides a discount without losing any of it', () => {
    expect(shareAmount(10, [1, 1, 1])).toEqual([3.33, 3.33, 3.34]);
    expect(shareAmount(0, [2, 3])).toEqual([0, 0]);
    // The part that is only free units takes none, and loses none.
    expect(shareAmount(10, [2, 1, 0])).toEqual([6.67, 3.33, 0]);
  });
});
