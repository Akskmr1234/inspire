import { useCallback } from 'react';
import { currencyPlaces } from '@/lib/currencies';
import { roundMoney } from '@/lib/money';
import { useMyFirm } from '@/lib/myFirm';

/**
 * The currency the firm in hand keeps its books in, and how its amounts round.
 *
 * Not the decimals a figure is shown to, which is a setting: an amount is worked out to
 * the currency's own smallest unit, so that what the screen adds up to is what the
 * server saves. Two places until the firm has been read.
 */
export function useBookCurrency(): {
  readonly places: number;
  readonly round: (value: number) => number;
} {
  const { firm } = useMyFirm();
  const places = currencyPlaces(firm?.baseCurrency);
  const round = useCallback((value: number) => roundMoney(value, places), [places]);

  return { places, round };
}
