import { useSettings } from '@/stores/settings';

/** The most decimals a quantity can have, which is as many as the server keeps. */
const MOST = 6;

/**
 * A quantity as every screen, report and print writes it.
 *
 * With at least the decimals chosen in Settings › Inventory, and never fewer than it has:
 * a shop that weighs its goods may want 2 shown as 2.000, but a scale's 1.255 is not
 * 1.26 because the shop likes two places.
 */
export function quantityText(value: number): string {
  const chosen = useSettings.getState().quantityPlaces;
  // Clamped for the reason `decimalsFor` gives: this is read from storage.
  const least = Number.isFinite(chosen)
    ? Math.min(MOST, Math.max(0, Math.trunc(chosen)))
    : 0;

  return value.toLocaleString(undefined, {
    minimumFractionDigits: least,
    maximumFractionDigits: MOST,
  });
}
