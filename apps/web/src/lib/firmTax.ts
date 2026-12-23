import { request } from '@/lib/api';
import { TaxRegime } from '@/lib/states';
import type { AppSettings } from '@/stores/settings';

/**
 * The tax the firm's own books charge.
 *
 * Kept on the firm rather than with its preferences: the server works out every
 * document's heads from it, and reads the state to tell IGST from CGST with SGST.
 */
export interface FirmTax {
  readonly regime: number;
  readonly stateCode: string | null;
}

/** The three settings that say what tax a firm charges. */
export type TaxChoice = Pick<AppSettings, 'taxEnabled' | 'taxRegime' | 'firmStateCode'>;

/** Reads what the books charge, or null where the server cannot say. */
export async function readFirmTax(): Promise<FirmTax | null> {
  try {
    const tax = await request<FirmTax>('/settings/tax');
    return typeof tax.regime === 'number' ? tax : null;
  } catch {
    return null;
  }
}

export const saveFirmTax = (tax: FirmTax): Promise<FirmTax> =>
  request<FirmTax>('/settings/tax', { method: 'PUT', body: tax });

/** What the settings ask the books to charge: nothing, with tax switched off. */
export function chosenTax(settings: TaxChoice): FirmTax {
  return {
    regime: settings.taxEnabled === false ? TaxRegime.none : settings.taxRegime,
    stateCode: settings.firmStateCode === '' ? null : settings.firmStateCode,
  };
}

/**
 * Whether the books charge what was asked of them. The state counts only under GST,
 * where it decides the tax; elsewhere it is a note of where the firm is.
 */
export function chargesAsAsked(books: FirmTax, asked: FirmTax): boolean {
  return (
    books.regime === asked.regime &&
    (asked.regime !== TaxRegime.indiaGst || books.stateCode === asked.stateCode)
  );
}
