import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CheckField, SelectField } from '@/components/Form';
import {
  COPIED_MASTERS,
  withNeeds,
  type CopiedMaster,
  type CopyMastersResult,
  type FirmSummary,
} from '@/lib/firms';

/** Which firm to copy masters from, and which; no firm for none. */
export interface MasterCopyChoice {
  readonly fromFirmId: string;
  readonly chosen: readonly CopiedMaster[];
}

/** The masters as they are offered: what a firm sells, then its accounts and parties. */
const GROUPS: readonly {
  readonly title: 'copyInventory' | 'copyAccounts';
  readonly masters: readonly CopiedMaster[];
}[] = [
  {
    title: 'copyInventory',
    masters: [
      'products',
      'units',
      'categories',
      'brands',
      'taxRates',
      'warehouses',
      'billsOfMaterials',
    ],
  },
  {
    title: 'copyAccounts',
    masters: [
      'customers',
      'suppliers',
      'agents',
      'employees',
      'ledgers',
      'accountGroups',
      'places',
    ],
  },
];

/**
 * The firm to copy masters from and the masters to copy, chosen one by one. What a master
 * cannot be copied without - a product's units and categories, a party's account groups -
 * is ticked with it and says what it comes with, so nobody is surprised to find it there.
 */
export function CopyMastersFields({
  value,
  onChange,
  firms,
  currency,
  optional = false,
  disabled = false,
}: {
  readonly value: MasterCopyChoice;
  readonly onChange: (value: MasterCopyChoice) => void;
  /** The firms that can be copied from. */
  readonly firms: readonly FirmSummary[];
  /** The currency of the firm copied into, to say so where prices come from another. */
  readonly currency: string;
  /** Whether not copying is a choice, as it is when a firm is added. */
  readonly optional?: boolean;
  readonly disabled?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const from = firms.find((firm) => firm.firmId === value.fromFirmId);
  const chosen = new Set(value.chosen);
  const copied = new Set(withNeeds(value.chosen));

  const toggle = (master: CopiedMaster, on: boolean): void =>
    onChange({
      ...value,
      chosen: on
        ? [...value.chosen, master]
        : value.chosen.filter((candidate) => candidate !== master),
    });

  // The masters chosen that bring this one with them.
  const bringers = (master: CopiedMaster): string =>
    value.chosen
      .filter(
        (candidate) => candidate !== master && withNeeds([candidate]).includes(master),
      )
      .map((candidate) => t(`firms.masters.${candidate}`))
      .join(', ');

  return (
    <div className="space-y-3">
      <SelectField<string>
        label={t('firms.copyFrom')}
        value={value.fromFirmId}
        onChange={(fromFirmId) => onChange({ ...value, fromFirmId })}
        options={[
          ...(optional ? [{ value: '', label: t('firms.copyNone') }] : []),
          ...firms.map((firm) => ({
            value: firm.firmId,
            label: `${firm.code} · ${firm.name}`,
          })),
        ]}
        disabled={disabled}
      />

      {from && (
        <>
          <p className="text-xs text-ink-muted">{t('firms.copyHint')}</p>
          {from.baseCurrency !== currency.trim().toUpperCase() &&
            currency.trim().length === 3 && (
              <p className="alert-warn text-xs">
                {t('firms.copyCurrency', {
                  from: from.name,
                  fromCurrency: from.baseCurrency,
                  currency: currency.trim().toUpperCase(),
                })}
              </p>
            )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost btn-xs"
              disabled={disabled}
              onClick={() => onChange({ ...value, chosen: [...COPIED_MASTERS] })}
            >
              {t('firms.copyAll')}
            </button>
            <button
              type="button"
              className="btn-ghost btn-xs"
              disabled={disabled || value.chosen.length === 0}
              onClick={() => onChange({ ...value, chosen: [] })}
            >
              {t('firms.copyClear')}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {GROUPS.map((group) => (
              <fieldset key={group.title} className="min-w-0 space-y-1">
                <legend className="mb-1 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                  {t(`firms.${group.title}`)}
                </legend>
                {group.masters.map((master) => {
                  const brought = copied.has(master) && !chosen.has(master);

                  return (
                    <div key={master}>
                      <CheckField
                        label={t(`firms.masters.${master}`)}
                        checked={copied.has(master)}
                        disabled={disabled || brought}
                        onChange={(on) => toggle(master, on)}
                      />
                      {brought && (
                        <p className="-mt-1 ps-[1.625rem] text-xs text-ink-muted">
                          {t('firms.copyNeeded', { names: bringers(master) })}
                        </p>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            ))}
          </div>

          {value.chosen.length === 0 && (
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {t('firms.copyChoose')}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** What a copy did, in a sentence or two for the screen that asked for it. */
export function describeCopy(
  t: TFunction,
  name: string,
  result: CopyMastersResult,
): string {
  const list = result.records
    .filter((records) => records.copied > 0)
    .map((records) => `${records.copied} ${t(`firms.masters.${records.records}`)}`)
    .join(', ');
  const sentences = [
    list ? t('firms.copiedNotice', { name, list }) : t('firms.copiedNothing', { name }),
  ];
  const barcodes =
    result.records.find((records) => records.records === 'barcodes')?.skipped ?? 0;

  if (barcodes > 0) {
    sentences.push(t('firms.copiedBarcodes', { count: barcodes }));
  }

  return sentences.join(' ');
}
