import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Field } from '@/components/Form';
import { SearchSelect } from '@/components/SearchSelect';
import type { ApiError } from '@/lib/api';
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

/** The lots of a product on the shelf, for a line to take one of. */
export function BatchPick({
  productId,
  warehouseId,
  value,
  placeholder,
  clearable = false,
  includeEmpty = false,
  onChange,
}: {
  readonly productId: string;
  readonly warehouseId: string;
  readonly value: string;
  /** What leaving it unchosen means, where that is an answer. */
  readonly placeholder?: string;
  readonly clearable?: boolean;
  /** Offers batches nothing is left of, for goods coming back into one. */
  readonly includeEmpty?: boolean;
  readonly onChange: (batchId: string, batch?: BatchStockRow) => void;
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

  return (
    <SearchSelect
      value={value}
      clearable={clearable}
      onChange={(batchId) =>
        onChange(
          batchId,
          (batches.data ?? []).find((batch) => batch.batchId === batchId),
        )
      }
      size="sm"
      label={t('stock.batch')}
      placeholder={placeholder ?? t('stock.choose')}
      options={(batches.data ?? []).map((batch) => ({
        value: batch.batchId,
        label: batch.batchNumber,
        detail: `${trim(batch.quantity)}${batch.expiresOn ? ` · ${batch.expiresOn}` : ''}`,
      }))}
    />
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
  mustExist = false,
  invalid = false,
  label,
  className,
}: {
  readonly productId: string;
  readonly warehouseId: string;
  readonly value: string;
  readonly onChange: (batchNumber: string) => void;
  /** Goods going back out, whose batch is already on file. */
  readonly mustExist?: boolean;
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
        placeholder={
          rules.autoNumbers && !mustExist ? t('stock.batchAuto') : t('stock.batchEnter')
        }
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
