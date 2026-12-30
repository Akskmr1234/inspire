import { listCustomers } from '@/lib/customers';
import { listLedgers } from '@/lib/ledgers';
import {
  listMaster,
  type BrandSummary,
  type CategorySummary,
  type UnitSummary,
} from '@/lib/inventory';
import { listSuppliers } from '@/lib/suppliers';
import { useSettings, type AppSettings } from '@/stores/settings';

/** Reads a master, or nothing when the user may not read it. */
async function rows<TRow>(
  read: () => Promise<readonly TRow[]>,
): Promise<readonly TRow[] | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

/**
 * Makes the firm's Primary records its defaults in Settings, once.
 *
 * The Primary customer, supplier, category and brand become the defaults a new
 * document or product starts with, where none has been chosen; a firm with a single
 * unit has that one as its stock unit. The godown needs nothing: left unset, Settings
 * already falls back to the master's default, which the Primary godown is.
 *
 * Run after the firm's settings are read, so what it fills in is the firm's. Each
 * master is read on its own, so one this user may not read leaves its default alone
 * rather than stopping the rest; and nothing is marked done unless one could be read.
 */
export async function applyPrimaryDefaults(): Promise<void> {
  if (useSettings.getState().primaryDefaultsApplied) return;

  const [customers, suppliers, categories, brands, units] = await Promise.all([
    rows(() => listCustomers('', true)),
    rows(() => listSuppliers('', true)),
    rows(() => listMaster<CategorySummary>('categories', false)),
    rows(() => listMaster<BrandSummary>('brands', false)),
    rows(() => listMaster<UnitSummary>('units', false)),
  ]);

  if ([customers, suppliers, categories, brands, units].every((read) => read === null)) {
    return;
  }

  const settings = useSettings.getState();
  const unset = (value: string): boolean => value.trim() === '';

  const customer = customers?.find((row) => row.isPrimary === true);
  const supplier = suppliers?.find((row) => row.isPrimary === true);
  const category = categories?.find((row) => row.isPrimary === true);
  const brand = brands?.find((row) => row.isPrimary === true);
  const unit = units?.length === 1 ? units[0] : undefined;

  const patch: Partial<AppSettings> = {
    primaryDefaultsApplied: true,
    ...(customer && unset(settings.defaultCustomerId)
      ? { defaultCustomerId: customer.customerId }
      : {}),
    ...(supplier && unset(settings.defaultSupplierId)
      ? { defaultSupplierId: supplier.supplierId }
      : {}),
    ...(category && unset(settings.defaultCategoryId)
      ? { defaultCategoryId: category.id }
      : {}),
    ...(brand && unset(settings.defaultBrandId) ? { defaultBrandId: brand.id } : {}),
    ...(unit && unset(settings.defaultStockUnitId)
      ? { defaultStockUnitId: unit.id }
      : {}),
  };

  settings.update(patch);
}

/** The settings that name one account, customer, supplier or employee. */
const NAMED_LEDGERS = [
  'defaultCustomerId',
  'defaultSupplierId',
  'walkInCustomerId',
  'defaultSalesman',
  'defaultBillingman',
  'defaultDebitAccountId',
  'defaultCreditAccountId',
  'defaultCashLedgerId',
  'defaultBankLedgerId',
] as const satisfies readonly (keyof AppSettings)[];

/**
 * Lets go of every default naming a record that went when the firm's masters were cleared,
 * and gives the firm its Primary ones again.
 *
 * What setup created stays - the cash and bank accounts, the charges - so a default naming
 * one of those is kept. An online payment type is kept too, without the bank account it
 * settled into where that has gone.
 */
export async function forgetClearedDefaults(): Promise<void> {
  const kept = await rows(() => listLedgers(false));
  const settings = useSettings.getState();
  const known = new Set((kept ?? []).map((ledger) => ledger.ledgerId));
  const ledgers: Partial<Record<(typeof NAMED_LEDGERS)[number], string>> = {};

  for (const name of NAMED_LEDGERS) {
    if (!known.has(settings[name])) ledgers[name] = '';
  }

  settings.update({
    ...ledgers,
    preferredWarehouseId: '',
    preferredWarehouseByBranch: {},
    defaultCategoryId: '',
    defaultStockUnitId: '',
    defaultBrandId: '',
    onlinePaymentTypes: settings.onlinePaymentTypes.map((type) =>
      known.has(type.ledgerId) ? type : { ...type, ledgerId: '' },
    ),
    defaultAdditionalLedgers: settings.defaultAdditionalLedgers.filter((row) =>
      known.has(row.ledgerId),
    ),
    primaryDefaultsApplied: false,
  });

  await applyPrimaryDefaults();
}
