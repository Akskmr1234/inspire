import { amountInWords, amountInWordsArabic } from '@/lib/amountInWords';
import { useMoney } from '@/lib/money';
import { useSettings } from '@/stores/settings';

/**
 * The currency chosen in Settings, as prints and reports name it.
 *
 * It names amounts in the configured currency only: a document in another currency, or
 * any document where none has been configured, keeps its code and its words as before.
 */
export function useCurrency(): {
  /** The symbol for the configured currency's code, else the code itself. */
  readonly label: (code: string | null | undefined) => string;
  /** The amount in English words, naming the currency where it is the configured one. */
  readonly words: (amount: number, code: string | null | undefined) => string;
  /** The amount in Arabic words, likewise. */
  readonly wordsArabic: (amount: number, code: string | null | undefined) => string;
} {
  const code = useSettings((state) => state.currencyCode);
  const symbol = useSettings((state) => state.currencySymbol);
  const unit = useSettings((state) => state.currencyUnit);
  const subunit = useSettings((state) => state.currencySubunit);
  const unitArabic = useSettings((state) => state.currencyUnitArabic);
  const subunitArabic = useSettings((state) => state.currencySubunitArabic);
  const indian = useSettings((state) => state.indianNumbering);
  const { places } = useMoney();

  const configured = (documentCode: string | null | undefined): boolean =>
    code.trim() !== '' &&
    (!documentCode || documentCode.trim().toUpperCase() === code.trim().toUpperCase());

  return {
    label: (documentCode) =>
      configured(documentCode) && symbol.trim() !== ''
        ? symbol.trim()
        : (documentCode ?? code),
    words: (amount, documentCode) =>
      configured(documentCode) && unit.trim() !== ''
        ? amountInWords(amount, {
            unit: unit.trim(),
            subunit: subunit.trim(),
            decimals: places,
            indian,
          })
        : `${documentCode ?? ''} ${amountInWords(amount, { decimals: places })}`.trim(),
    wordsArabic: (amount, documentCode) =>
      configured(documentCode) && unitArabic.trim() !== ''
        ? amountInWordsArabic(amount, {
            unit: unitArabic.trim(),
            subunit: subunitArabic.trim(),
            decimals: places,
          })
        : // The code stands where the name would: before "only", not after it.
          amountInWordsArabic(amount, {
            unit: documentCode ?? '',
            decimals: places,
          }),
  };
}
