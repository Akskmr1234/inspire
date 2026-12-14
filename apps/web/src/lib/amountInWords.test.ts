import { describe, expect, it } from 'vitest';
import { amountInWords, amountInWordsArabic } from '@/lib/amountInWords';

describe('amount in words', () => {
  it('writes English', () => {
    expect(amountInWords(1250.5)).toBe('One Thousand Two Hundred Fifty and 50/100 Only');
  });

  it('writes Arabic, units before tens and the scale words in their counted forms', () => {
    expect(amountInWordsArabic(25)).toBe('خمسة وعشرون فقط');
    expect(amountInWordsArabic(100)).toBe('مائة فقط');
    expect(amountInWordsArabic(2000)).toBe('ألفان فقط');
    expect(amountInWordsArabic(3000)).toBe('ثلاثة آلاف فقط');
    expect(amountInWordsArabic(11000)).toBe('أحد عشر ألف فقط');
    expect(amountInWordsArabic(1250.5)).toBe('ألف ومائتان وخمسون و50/100 فقط');
    expect(amountInWordsArabic(1_000_000)).toBe('مليون فقط');
  });

  it('names the currency and its subunit where they are given', () => {
    expect(amountInWords(1250.75, { unit: 'Dirhams', subunit: 'Fils' })).toBe(
      'Dirhams One Thousand Two Hundred Fifty and Seventy Five Fils Only',
    );
    expect(amountInWords(1000, { unit: 'Dirhams', subunit: 'Fils' })).toBe(
      'Dirhams One Thousand Only',
    );
    // Three places where a thousand fils make the dinar.
    expect(amountInWords(12.345, { unit: 'Dinars', subunit: 'Fils', decimals: 3 })).toBe(
      'Dinars Twelve and Three Hundred Forty Five Fils Only',
    );
  });

  it('counts in lakhs and crores for rupees', () => {
    const rupees = { unit: 'Rupees', subunit: 'Paise', indian: true };
    expect(amountInWords(120050.5, rupees)).toBe(
      'Rupees One Lakh Twenty Thousand Fifty and Fifty Paise Only',
    );
    expect(amountInWords(12_345_678, rupees)).toBe(
      'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only',
    );
  });

  it('names the currency in Arabic too', () => {
    expect(amountInWordsArabic(1250.5, { unit: 'درهم', subunit: 'فلس' })).toBe(
      'ألف ومائتان وخمسون درهم وخمسون فلس فقط',
    );
  });
});
