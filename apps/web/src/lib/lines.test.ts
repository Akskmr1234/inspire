import { describe, expect, it } from 'vitest';
import { codeOf, lineWithoutQuantity } from '@/lib/lines';

const line = (
  productId: string,
  quantity: string,
): { productId: string; quantity: string } => ({
  productId,
  quantity,
});

describe('a line without a quantity', () => {
  it('is found where it names a product, and an empty line is passed over', () => {
    expect(lineWithoutQuantity([line('p1', '2'), line('', ''), line('p2', '')])).toBe(2);
    expect(lineWithoutQuantity([line('p1', '2'), line('', '')])).toBe(-1);
  });

  it('counts whatever the screen says is a quantity', () => {
    // A count sheet takes a nought: none were found.
    expect(lineWithoutQuantity([line('p1', '0')])).toBe(0);
    expect(
      lineWithoutQuantity([line('p1', '0')], (entry) => entry.quantity.trim() !== ''),
    ).toBe(-1);
  });

  it('is named by its product', () => {
    expect(codeOf([{ id: 'p1', code: 'PEN-BL' }], 'p1')).toBe('PEN-BL');
    expect(codeOf(undefined, 'p1')).toBe('');
  });
});
