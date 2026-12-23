import { useEffect, useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Field } from '@/components/Form';
import { SearchSelect } from '@/components/SearchSelect';
import type { ApiError } from '@/lib/api';
import { shortageOf, type BatchShare, type BatchShortage } from '@/lib/batches';
import { DEFAULT_POLICIES, getPolicies, type FirmPolicies } from '@/lib/policies';
import { fetchProductBatches, type BatchStockRow } from '@/lib/stock';

function trim(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

/** What the firm has chosen about batches, as the entry screens need it. */
export interface BatchRules {
  /** Whether the firm manages batches, so a product may be put on them. */
  readonly managed: boolean;
  /** Whether a batch left blank on goods coming in is numbered on saving. */
  readonly autoNumbers: boolean;
  /** Whether an expiry date is asked for. */
  readonly expiry: boolean;
}

/**
 * The firm's batch rules, from the policies the server enforces.
 *
 * With batches switched off a product still held in them keeps working - its stock is
 * recorded batch by batch - so its goods are numbered without being asked about.
 */
export function useBatchRules(): BatchRules {
  const { data } = useQuery<FirmPolicies, ApiError>({
    queryKey: ['firm-policies'],
    queryFn: getPolicies,
    staleTime: 60 * 1000,
  });
  const policies = data ?? DEFAULT_POLICIES;

  return {
    managed: policies.batchManagement,
    autoNumbers: policies.autoBatchNumbers || !policies.batchManagement,
    expiry: policies.batchManagement && policies.batchExpiry,
  };
}

/** Says a batch is short of what its line takes, and offers the rest out of others. */
export function BatchShort({
  shortage,
  onSplit,
}: {
  readonly shortage: BatchShortage;
  /** Told the batches to take the goods out of, each for a line of its own. */
  readonly onSplit: (shares: readonly BatchShare[]) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { held, shares } = shortage;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
      {t('stock.batchHolds', { quantity: trim(held) })}
      {shares && (
        <button
          type="button"
          onClick={() => onSplit(shares)}
          className="btn-secondary btn-xs"
        >
          {t('stock.splitBatches')}
        </button>
      )}
    </div>
  );
}

/** What a line takes of its batch, so one that is short of it can be made up from others. */
interface BatchTake {
  readonly quantity: number;
  /** The units it names, which stay with their batch. */
  readonly serials?: readonly string[];
  /** The batches the product's other lines take, as `value` keeps them. */
  readonly taken?: readonly string[];
  /** Whether expired goods may go: back to their supplier, say, but not to a customer. */
  readonly expiredToo?: boolean;
  readonly onSplit: (shares: readonly BatchShare[]) => void;
}

/**
 * The lots of a product on the shelf, for a line to take one of: what is left of each,
 * and when it expires.
 */
export function BatchPick({
  productId,
  warehouseId,
  value,
  byNumber = false,
  placeholder,
  clearable = false,
  includeEmpty = false,
  pickOnly = false,
  take,
  onChange,
}: {
  readonly productId: string;
  readonly warehouseId: string;
  readonly value: string;
  /** Whether the line keeps the batch by its number rather than its identifier. */
  readonly byNumber?: boolean;
  /** What leaving it unchosen means, where that is an answer. */
  readonly placeholder?: string;
  readonly clearable?: boolean;
  /** Offers batches nothing is left of, for goods coming back into one. */
  readonly includeEmpty?: boolean;
  /** Takes the batch by itself where there is only one it could be. */
  readonly pickOnly?: boolean;
  /** What the line takes of it, on goods going out. */
  readonly take?: BatchTake | undefined;
  /** Told the batch chosen, by its identifier or, `byNumber`, its number. */
  readonly onChange: (chosen: string, batch?: BatchStockRow) => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  const batches = useQuery<readonly BatchStockRow[], ApiError>({
    queryKey: [
      'product-batches',
      productId,
      warehouseId,
      ...(includeEmpty ? ['all'] : []),
    ],
    queryFn: () => fetchProductBatches(productId, warehouseId, includeEmpty),
    enabled: productId !== '' && warehouseId !== '',
  });

  const found = batches.data ?? [];
  const keyOf = (batch: BatchStockRow): string =>
    byNumber ? batch.batchNumber : batch.batchId;
  const only = found.length === 1 ? found[0] : undefined;

  // Guarded rather than given a dependency list: `onChange` is a new function on every
  // render, and once the batch is taken there is nothing left to do.
  useEffect(() => {
    if (pickOnly && value === '' && only) {
      onChange(keyOf(only), only);
    }
  });

  const chosen = found.find((batch) => keyOf(batch) === value);
  const shortage =
    take && chosen
      ? shortageOf({
          batches: found,
          chosen: chosen.batchNumber,
          quantity: take.quantity,
          serials: take.serials ?? [],
          taken: found
            .filter((batch) => take.taken?.includes(keyOf(batch)))
            .map((batch) => batch.batchNumber),
          expiredToo: take.expiredToo ?? false,
        })
      : null;

  const picker = (
    <SearchSelect
      value={value}
      clearable={clearable}
      onChange={(chosen) =>
        onChange(
          chosen,
          found.find((batch) => keyOf(batch) === chosen),
        )
      }
      size="sm"
      label={t('stock.batch')}
      placeholder={placeholder ?? t('stock.chooseBatch')}
      options={[
        ...found.map((batch) => ({
          value: keyOf(batch),
          label: batch.batchNumber,
          detail: [
            t('stock.batchLeft', { quantity: trim(batch.quantity) }),
            ...(batch.daysToExpiry !== null && batch.daysToExpiry < 0
              ? [t('stock.expired')]
              : []),
          ].join(' · '),
          ...(batch.expiresOn ? { meta: batch.expiresOn } : {}),
        })),
        // A document opened again names a batch that may since have been used up.
        ...(byNumber && value !== '' && !found.some((batch) => keyOf(batch) === value)
          ? [{ value, label: value }]
          : []),
      ]}
    />
  );

  // Laid out the same whether or not it is short, so the picker keeps its place.
  return take ? (
    <div className="flex flex-col gap-1">
      {picker}
      {shortage && <BatchShort shortage={shortage} onSplit={take.onSplit} />}
    </div>
  ) : (
    picker
  );
}

/**
 * The batch goods are arriving in: typed off the carton, or left for the server.
 *
 * Blank is an answer where the firm lets batches number themselves, and the box says so.
 * The product's own batches are offered as it is typed into, so more of a lot already on
 * the shelf joins it rather than opening a second one under a mistyped number.
 */
export function BatchNumberInput({
  productId,
  warehouseId,
  value,
  onChange,
  invalid = false,
  label,
  className,
}: {
  readonly productId: string;
  readonly warehouseId: string;
  readonly value: string;
  readonly onChange: (batchNumber: string) => void;
  readonly invalid?: boolean;
  /** A caption above the box; without one the box names itself to a screen reader. */
  readonly label?: string;
  readonly className?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const rules = useBatchRules();
  const id = useId();

  const batches = useQuery<readonly BatchStockRow[], ApiError>({
    queryKey: ['product-batches', productId, warehouseId],
    queryFn: () => fetchProductBatches(productId, warehouseId),
    enabled: productId !== '' && warehouseId !== '',
  });

  const input = (
    <>
      <input
        id={id}
        list={`${id}-known`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={rules.autoNumbers ? t('stock.batchAuto') : t('stock.batchEnter')}
        aria-label={label ?? t('stock.batch')}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        className={clsx(
          'field-input-sm font-mono text-xs',
          invalid && 'field-invalid',
          label === undefined && className,
        )}
      />
      <datalist id={`${id}-known`}>
        {(batches.data ?? []).map((batch) => (
          <option key={batch.batchId} value={batch.batchNumber}>
            {`${trim(batch.quantity)}${batch.expiresOn ? ` · ${batch.expiresOn}` : ''}`}
          </option>
        ))}
      </datalist>
    </>
  );

  return label === undefined ? (
    input
  ) : (
    <Field label={label} htmlFor={id} className={className}>
      {input}
    </Field>
  );
}
