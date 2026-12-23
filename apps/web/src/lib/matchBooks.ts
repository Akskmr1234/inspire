import { chosenTax, readFirmTax, saveFirmTax } from '@/lib/firmTax';
import { TaxRegime } from '@/lib/states';
import { useSession } from '@/stores/session';
import { useSettings } from '@/stores/settings';

/**
 * Has the books charge no tax where the firm's settings say it charges none.
 *
 * Tax switched off was once kept with the screens alone. They charged nothing, while a
 * bill the server raised by itself, from a delivery note or a return, still did. Run by
 * the first person to sign in who may change the settings; from then on the two are saved
 * together. Any other tax the books are behind on is left for Settings to point out,
 * because charging a different one is for somebody to decide.
 */
export async function matchBooksTax(): Promise<void> {
  const settings = useSettings.getState();

  if (settings.sync !== 'firm' || chosenTax(settings).regime !== TaxRegime.none) return;
  if (!useSession.getState().can('platform:setting:edit')) return;

  const books = await readFirmTax();
  if (!books || books.regime === TaxRegime.none) return;

  // Refused or out of reach, it is tried again at the next sign-in.
  await saveFirmTax({ ...books, regime: TaxRegime.none }).catch(() => undefined);
}
