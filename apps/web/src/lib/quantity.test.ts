import { afterEach, describe, expect, it } from 'vitest';
import { useSettings } from '@/stores/settings';
import { quantityText } from './quantity';

afterEach(() => useSettings.setState({ quantityPlaces: 0 }));

describe('a quantity on a screen, a report or a print', () => {
  it('is written as it was entered until the firm says otherwise', () => {
    expect([2, 0.5, 1.255, 1200, 0].map(quantityText)).toEqual([
      '2',
      '0.5',
      '1.255',
      '1,200',
      '0',
    ]);
    // What adding tenths leaves behind is not part of it.
    expect(quantityText(0.1 + 0.2)).toBe('0.3');
  });

  it('has at least the decimals chosen, and loses none it had', () => {
    useSettings.setState({ quantityPlaces: 2 });
    expect([2, 0.5, 1.255].map(quantityText)).toEqual(['2.00', '0.50', '1.255']);
  });

  it('survives a stored setting that is no number of places', () => {
    for (const places of [Number.NaN, -3]) {
      useSettings.setState({ quantityPlaces: places });
      expect(quantityText(2)).toBe('2');
    }
    useSettings.setState({ quantityPlaces: 90 });
    expect(quantityText(2)).toBe('2.000000');
  });
});
