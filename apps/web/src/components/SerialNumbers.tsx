import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Modal, ModalButton } from '@/components/Modal';
import type { ApiError } from '@/lib/api';
import type { InvoiceUnits } from '@/lib/loadFrom';
import {
  fetchProductBatches,
  fetchProductSerials,
  fetchStockValuation,
  SerialStatus,
  type BatchStockRow,
  type SerialNumberView,
  type StockValuationReport,
} from '@/lib/stock';
import { useGodownsOn, useSettings } from '@/stores/settings';

/**
 * Whether serial numbers are offered at all.
 *
 * The firm's own setting, off unless switched on: a business that does not track
 * handsets by IMEI was shown a "Requires Serial Number / IMEI" box on every line of
 * every invoice. Switched off, no screen asks for a serial number and the server takes
 * documents without them; switched on, they are offered where a product is tracked by
 * serial number and never demanded.
 */
export function useSerialNumbersEnabled(): boolean {
  return useSettings((state) => state.enableSerialNumbers);
}

/**
 * Which way the goods are moving, which decides where the numbers come from.
 *
 * `out` - a sale, a return to a supplier, an issue: the units are on the shelf, so they
 * are picked from what the warehouse holds. `back` - a customer's return: the units are
 * ones the firm sold, so they are picked from those. `in` - a purchase or a receipt: the
 * units are new, so their numbers are typed or scanned. `count` - a stock count: the
 * units on the shelf that are missing are ticked, and ones found that the shelf was not
 * thought to hold are typed.
 */
export type SerialDirection = 'out' | 'back' | 'in' | 'count';

/**
 * The serial numbers of one line: a summary, and the button that opens the picker.
 *
 * In place of the block of tags and buttons that used to sit under every serialised
 * line: one row saying how many are named and how many could be, because the numbers
 * are optional - a line may name all, some or none of its units.
 */
export function SerialLineSummary({
  chosen,
  quantity,
  onOpen,
}: {
  readonly chosen: readonly string[];
  /** How many units the line moves; null where the numbers are not limited by it. */
  readonly quantity: number | null;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const most =
    quantity === null
      ? chosen.length
      : Number.isFinite(quantity) && quantity > 0
        ? Math.floor(quantity)
        : 0;
  // The quantity was brought down after the units were chosen. Said here rather than
  // left for the save to refuse, because this is the line it has to be put right on.
  const short = chosen.length > most;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span
        className={clsx(
          'font-medium',
          short ? 'text-red-600 dark:text-red-400' : 'text-ink-muted',
        )}
      >
        {t('serials.summary', { chosen: chosen.length, most })}
        {short && ` — ${t('serials.tooMany')}`}
      </span>

      {chosen.slice(0, 4).map((number) => (
        <span
          key={number}
          className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] text-ink"
        >
          {number}
        </span>
      ))}
      {chosen.length > 4 && <span className="text-ink-muted">+{chosen.length - 4}</span>}

      <button type="button" onClick={onOpen} className="btn-secondary btn-xs">
        {chosen.length > 0 ? t('serials.change') : t('serials.choose')}
      </button>
    </div>
  );
}

/**
 * Picks the serial numbers for one line.
 *
 * For goods going out it lists the units the warehouse holds and lets somebody tick the
 * ones in their hand, or scan one to tick it; for goods coming in it takes numbers as
 * they are typed or scanned. The quantity follows the numbers - three handsets scanned
 * are three being sold - and can be raised past them by hand, for units that have no
 * number to give.
 */
export function SerialPickerDialog({
  productId,
  productLabel,
  warehouseId,
  direction,
  chosen,
  quantity,
  batchNumber = '',
  oneBatch = false,
  fixedQuantity = false,
  among,
  onDone,
  onClose,
}: {
  readonly productId: string;
  readonly productLabel: string;
  readonly warehouseId: string;
  readonly direction: SerialDirection;
  readonly chosen: readonly string[];
  readonly quantity: number;
  /** The batch the line takes, whose units are the only ones it can name. */
  readonly batchNumber?: string;
  /** The line takes one batch, so where none is named yet the first unit picked names it. */
  readonly oneBatch?: boolean;
  /** The quantity is settled elsewhere - a count's difference - and is not asked here. */
  readonly fixedQuantity?: boolean;
  /** The invoice goods are returned against, whose units are the only ones it can take. */
  readonly among?: InvoiceUnits | undefined;
  readonly onDone: (
    serials: readonly string[],
    quantity: number,
    /** The batch the units are all of, or nothing where they are of none or of several. */
    batchNumber: string,
  ) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  // With one godown, every unit is in it: saying so on each would be noise.
  const godownsOn = useGodownsOn();
  const [picked, setPicked] = useState<readonly string[]>(chosen);
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [total, setTotal] = useState(
    String(Math.max(Number.isFinite(quantity) ? quantity : 0, chosen.length)),
  );
  const counting = direction === 'count';
  // Numbers may be new to the system on goods arriving, and on goods a count turned up.
  const takesNew = direction === 'in' || counting;

  /**
   * Takes a new set of numbers, and the quantity with them.
   *
   * Up as far as the numbers need; and back down with them only while they are all the
   * line has, since a quantity raised by hand is counting units that have no number.
   */
  const take = (next: readonly string[]): void => {
    setTotal((current) => {
      const now = Number(current);
      const followed = !Number.isFinite(now) || now <= picked.length;
      return String(followed ? Math.max(next.length, 1) : Math.max(now, next.length));
    });
    setPicked(next);
  };

  const units = useQuery<readonly SerialNumberView[], ApiError>({
    queryKey: [
      'serial-picker',
      productId,
      direction === 'back' ? '' : warehouseId,
      direction,
    ],
    queryFn: () =>
      direction === 'back'
        ? fetchProductSerials(productId, undefined, true)
        : fetchProductSerials(productId, warehouseId),
    enabled: direction !== 'in' && productId !== '',
  });

  // What may be picked: on the shelf for goods going out, sold for a customer return.
  const movable = useMemo(
    () =>
      (units.data ?? []).filter((unit) =>
        direction === 'back'
          ? unit.status === SerialStatus.issued
          : unit.status === SerialStatus.inStock ||
            unit.status === SerialStatus.returnedFromCustomer,
      ),
    [units.data, direction],
  );

  /** The batches a set of units is of, each once. */
  const lotsOf = (numbers: readonly string[]): readonly string[] => [
    ...new Set(
      numbers
        .map((number) => movable.find((unit) => unit.number === number)?.batchNumber)
        .filter((lot): lot is string => Boolean(lot)),
    ),
  ];

  const batch = (
    batchNumber.trim() ||
    (oneBatch && lotsOf(picked)[0]) ||
    ''
  ).toLowerCase();
  const inBatch = (unit: SerialNumberView, lot: string): boolean =>
    lot === '' || (unit.batchNumber ?? '').toLowerCase() === lot;
  const onInvoice = (unit: SerialNumberView): boolean =>
    !among || among.numbers.includes(unit.number);
  const offered = movable.filter((unit) => inBatch(unit, batch) && onInvoice(unit));

  // What the shelf holds altogether, so the units nobody has a number for can be told
  // from the ones that have: by batch where the line takes one, and by product otherwise.
  // An invoice that names its units names them all, so there it says nothing.
  const leaving = direction === 'out' && !among && productId !== '' && warehouseId !== '';
  const batches = useQuery<readonly BatchStockRow[], ApiError>({
    queryKey: ['product-batches', productId, warehouseId],
    queryFn: () => fetchProductBatches(productId, warehouseId),
    enabled: leaving && batch !== '',
  });
  const valuation = useQuery<StockValuationReport, ApiError>({
    queryKey: ['stock-valuation', 'picker', warehouseId],
    queryFn: () => fetchStockValuation(warehouseId, '', true),
    staleTime: 60 * 1000,
    enabled: leaving && batch === '',
  });
  const held =
    batch === ''
      ? valuation.data?.rows
          .filter((row) => row.productId === productId)
          .reduce((sum, row) => sum + row.quantity, 0)
      : batches.data
          ?.filter((row) => row.batchNumber.toLowerCase() === batch)
          .reduce((sum, row) => sum + row.quantity, 0);

  const unnumbered =
    leaving && held !== undefined && units.isSuccess
      ? Math.max(held - offered.length, 0)
      : null;
  const wanted = Number(total);
  const without = Number.isFinite(wanted) ? Math.max(wanted - picked.length, 0) : 0;

  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? offered.filter((unit) => unit.number.toLowerCase().includes(needle))
    : offered;

  const toggle = (number: string): void =>
    take(
      picked.includes(number) ? picked.filter((n) => n !== number) : [...picked, number],
    );

  // A scan or a typed number. Going out, it has to be a unit the shelf holds - a
  // number that is not there is a mistyped number, and saying so now is kinder than
  // the server saying it on save. Coming in, any new number is taken.
  // Several at once where they were pasted out of a spreadsheet.
  const read = (): { next: readonly string[]; refused: string | null } => {
    const next = [...picked];
    let lot = batch;
    let refused: string | null = null;

    for (const number of typed.split(/[\s,;]+/).filter((part) => part !== '')) {
      if (next.some((n) => n.toLowerCase() === number.toLowerCase())) {
        refused = t('serials.alreadyChosen', { number });
        continue;
      }

      const unit = movable.find(
        (candidate) => candidate.number.toLowerCase() === number.toLowerCase(),
      );

      if (among && !takesNew && !(unit && onInvoice(unit))) {
        refused = t('serials.notOnInvoice', { number, invoice: among.invoice });
      } else if (unit && inBatch(unit, lot)) {
        next.push(unit.number);
        lot ||= (oneBatch && unit.batchNumber?.toLowerCase()) || '';
      } else if (unit?.batchNumber) {
        refused = t('serials.otherBatch', {
          number: unit.number,
          batch: unit.batchNumber,
        });
      } else if (takesNew) {
        next.push(number);
      } else {
        refused = t(direction === 'back' ? 'serials.notSold' : 'serials.notOnShelf', {
          number,
        });
      }
    }

    return { next, refused };
  };

  const enter = (): void => {
    const { next, refused } = read();

    setTyped('');
    setNotice(refused);

    if (next.length !== picked.length) {
      take(next);
    }
  };

  // A number still in the box counts: Done straight after typing one means it was meant.
  const done = (): void => {
    const { next, refused } = read();

    if (refused !== null) {
      enter();
      return;
    }

    const lots = lotsOf(next);

    onDone(
      next,
      Math.max(Number.isFinite(wanted) ? wanted : 0, next.length),
      lots.length === 1 ? lots[0]! : '',
    );
  };

  return (
    <Modal
      title={t('serials.title', { product: productLabel })}
      size="form"
      onClose={onClose}
    >
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              enter();
            }
          }}
          placeholder={t('serials.scanPlaceholder')}
          aria-label={t('serials.scanPlaceholder')}
          className="field-input font-mono"
        />
        <button type="button" onClick={enter} className="btn-secondary btn-sm shrink-0">
          {t('serials.add')}
        </button>
      </div>

      {counting && <p className="text-xs text-ink-muted">{t('serials.countHint')}</p>}
      {notice && <p className="alert-warn text-xs">{notice}</p>}

      {picked.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {picked.map((number) => (
            <span
              key={number}
              className="inline-flex items-center gap-1 rounded-md border border-brand-500/30 bg-brand-50 px-2 py-0.5 font-mono text-xs text-brand-800 dark:bg-brand-500/15 dark:text-brand-200"
            >
              {number}
              <button
                type="button"
                onClick={() => toggle(number)}
                aria-label={t('serials.remove', { number })}
                className="font-bold hover:text-red-600"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {direction !== 'in' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-ink">
              {among
                ? t('serials.onInvoice', { invoice: among.invoice })
                : direction === 'back'
                  ? t('serials.soldUnits')
                  : t('serials.onShelf')}{' '}
              <span className="font-normal text-ink-muted">
                ({offered.length})
                {unnumbered !== null &&
                  unnumbered > 0 &&
                  ` · ${t('serials.stockWithout', { count: unnumbered })}`}
              </span>
            </h4>
            {offered.length > 8 && (
              <input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t('serials.filter')}
                aria-label={t('serials.filter')}
                className="field-input-sm w-40"
              />
            )}
          </div>

          {units.isPending && (
            <p className="text-xs text-ink-muted">{t('common.loading')}</p>
          )}

          {!units.isPending && offered.length === 0 && (
            <p className="text-xs text-ink-muted">
              {direction === 'back' ? t('serials.noneSold') : t('serials.noneOnShelf')}
            </p>
          )}

          <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {shown.map((unit) => {
              const on = picked.includes(unit.number);

              return (
                <li key={unit.serialNumberId}>
                  <label
                    className={clsx(
                      'flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm',
                      on && 'bg-brand-50/60 dark:bg-brand-500/10',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggle(unit.number)}
                    />
                    <span className="font-mono">{unit.number}</span>
                    <span className="ms-auto text-xs text-ink-muted">
                      {[
                        unit.batchNumber,
                        godownsOn ? unit.warehouseName : null,
                        unit.warrantyUntil &&
                          t('serials.warrantyTo', { date: unit.warrantyUntil }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {unnumbered !== null && without > unnumbered && (
        <p className="alert-warn text-xs">
          {unnumbered === 0
            ? t('serials.allNumbered')
            : t('serials.tooManyWithout', { count: unnumbered })}
        </p>
      )}

      <div className="form-actions justify-between">
        {counting || fixedQuantity ? (
          <span className="text-xs text-ink-muted">
            {t('serials.summary', {
              chosen: picked.length,
              most: counting ? picked.length : quantity,
            })}
          </span>
        ) : (
          <label className="flex items-center gap-2 text-xs text-ink-muted">
            {t('serials.quantity')}
            <input
              type="number"
              min={Math.max(picked.length, 1)}
              step="1"
              inputMode="numeric"
              value={total}
              onChange={(event) => setTotal(event.target.value)}
              onBlur={() =>
                setTotal((current) =>
                  String(Math.max(Number(current) || 0, picked.length)),
                )
              }
              className="field-input-sm w-20 text-end tabular-nums"
            />
            <span>
              {t('serials.pickedOf', {
                chosen: picked.length,
                quantity: Math.max(Number.isFinite(wanted) ? wanted : 0, picked.length),
              })}
              {without > 0 && ` · ${t('serials.withoutNumber', { count: without })}`}
            </span>
          </label>
        )}
        <div className="flex gap-2">
          <ModalButton onClick={onClose}>{t('common.cancel')}</ModalButton>
          <ModalButton primary onClick={done}>
            {t('serials.done')}
          </ModalButton>
        </div>
      </div>
    </Modal>
  );
}
