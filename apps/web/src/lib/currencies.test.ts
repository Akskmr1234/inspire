import { describe, expect, it } from 'vitest';
import { currencyOptions } from '@/lib/currencies';

describe('the currencies a firm can keep its books in', () => {
  const values = (language: string, current?: string): readonly string[] =>
    currencyOptions(language, current).map((option) => option.value);

  it('starts with those of the countries in Settings, and has the rest of the world', () => {
    const all = values('en');
    expect(all.slice(0, 3)).toEqual(['AED', 'SAR', 'QAR']);
    expect(all).toEqual(expect.arrayContaining(['KWD', 'JPY', 'SEK', 'XAF']));
    // Each once, and none that no longer buys anything.
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain('DEM');
  });

  it('names them in the language in use', () => {
    const kuwaiti = (language: string): string | undefined =>
      currencyOptions(language).find((option) => option.value === 'KWD')?.label;
    expect(kuwaiti('en')).toBe('KWD — Kuwaiti Dinar');
    expect(kuwaiti('ar')).toBe('KWD — دينار كويتي');
  });

  it('keeps one a firm already has, whatever it is', () => {
    expect(values('en', 'XYZ')).toContain('XYZ');
    expect(() => currencyOptions('en', '')).not.toThrow();
  });
});
