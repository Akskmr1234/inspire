import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { EmptyState, ReportFrame, Spinner, moneyAlways } from '@/components/ReportFrame';
import { StatusBadge, type StatusTone } from '@/components/StatusBadge';
import { useCurrency } from '@/lib/currency';
import { request, type ApiError } from '@/lib/api';
import { SearchSelect } from '@/components/SearchSelect';
import { VoucherCancelDialog, VoucherPrintDialog } from '@/components/VoucherEditDialog';
import { VoucherLink, VoucherReference } from '@/components/VoucherView';
import { isOpenToChange, KIND_PATH, kindOf, type VoucherOrigin } from '@/lib/vouchers';
import { useSession } from '@/stores/session';
import { today } from '@/lib/dates';

/** The voucher statuses, keyed by the wire value the API serialises them as. */
const STATUS_NAME: Record<number, string> = { 1: 'Draft', 2: 'Posted', 3: 'Cancelled' };

/** The voucher types, keyed by the wire value, for the `voucherTypes.<name>` lookup. */
const TYPE_NAME: Record<number, string> = {
  1: 'CashReceipt',
  2: 'BankReceipt',
  3: 'CashPayment',
  4: 'BankPayment',
  5: 'Journal',
  6: 'Contra',
};

/** Draft is still somebody's to finish, posted is done, cancelled did not happen. */
const STATUS_TONES: Record<number, StatusTone> = { 1: 'warn', 2: 'success', 3: 'danger' };

/**
 * The screen a voucher of each type is entered on.
 *
 * Posting now leaves the entry screen for this list, which is what somebody asked
 * for and also what loses them the next entry: a cashier taking twenty receipts over
 * a counter would be walking back through the menu nineteen times. The banner the
 * redirect arrives with carries the way back, so the round trip is one click.
 */
const ENTRY_PATH: Record<number, string> = {
  1: '/accounting/receipts/new',
  2: '/accounting/receipts/new',
  3: '/accounting/payments/new',
  4: '/accounting/payments/new',
  5: '/accounting/journals/new',
  6: '/accounting/journals/new',
};

interface VoucherReportLine {
  readonly voucherId: string;
  readonly date: string;
  readonly voucherNumber: string;
  readonly type: number;
  readonly status: number;
  readonly referenceNumber: string | null;
  readonly narration: string | null;
  readonly currency: string;
  readonly exchangeRate: number;
  readonly documentAmount: number;
  readonly baseAmount: number;
  readonly origin?: VoucherOrigin | null;
}

interface VoucherReport {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly vouchers: readonly VoucherReportLine[];
  readonly voucherCount: number;
  readonly totalBaseAmount: number;
  /** Keyed by the status's wire value as a string, e.g. `{ "2": 5, "3": 1 }`. */
  readonly countByStatus: Readonly<Record<string, number>>;
  readonly currencies: readonly string[];
}

function startOfMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Reads a status's count from the server's tally, under either key form.
 *
 * System.Text.Json has serialised enum dictionary keys as the numeric value in some
 * framework versions and the name in others; looking under both keeps the summary
 * right rather than silently reading every count as zero.
 */
function countFor(counts: Readonly<Record<string, number>>, value: number): number {
  const name = STATUS_NAME[value];

  return counts[String(value)] ?? (name === undefined ? undefined : counts[name]) ?? 0;
}

/** A voucher's status, in the badge every other list here uses. */
function VoucherStatus({ status }: { readonly status: number }): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <StatusBadge
      tone={STATUS_TONES[status] ?? 'neutral'}
      label={t(`voucherStatus.${STATUS_NAME[status]}`)}
      struck={status === 3}
    />
  );
}

/**
 * The voucher report: a register of vouchers by document.
 *
 * Where the day book reads a period line by line and posted-only, this reads it
 * document by document and across every status - the drafts still to be posted, the
 * cancelled entry somebody is asking about. Amounts are shown in each voucher's own
 * currency and totalled in the base currency, the one figure that sums across them.
 */
export function VoucherReportPage(): React.JSX.Element {
  const { t } = useTranslation();
  const named = useCurrency();

  /*
    An entry screen sends somebody here on a successful post: `type` narrows the list
    to the kind of voucher they were entering, and `posted` names the one they just
    made, which is the only way they can tell the redirect worked rather than that
    they lost the entry.
  */
  const [params, setParams] = useSearchParams();
  const arrivedFrom = params.get('type') ?? '';
  const justPosted = params.get('posted');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const can = useSession((state) => state.can);

  // A voucher being cancelled from the list, and what came of it.
  const [cancelling, setCancelling] = useState<VoucherReportLine | null>(null);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const finished = (message: string): void => {
    setCancelling(null);
    setNotice(message);
    void queryClient.invalidateQueries({ queryKey: ['voucher-report'] });
    void queryClient.invalidateQueries({ queryKey: ['voucher'] });
    void queryClient.invalidateQueries({ queryKey: ['trial-balance'] });
  };

  const [from, setFrom] = useState(startOfMonth());
  const [to, setTo] = useState(today());
  const [type, setType] = useState(arrivedFrom);
  const [status, setStatus] = useState('');
  const [criteria, setCriteria] = useState({
    from: startOfMonth(),
    to: today(),
    type: arrivedFrom,
    status: '',
  });

  const query = useQuery<VoucherReport, ApiError>({
    queryKey: [
      'voucher-report',
      criteria.from,
      criteria.to,
      criteria.type,
      criteria.status,
    ],
    queryFn: () => {
      const params = new URLSearchParams({ from: criteria.from, to: criteria.to });

      if (criteria.type) {
        params.set('type', criteria.type);
      }

      if (criteria.status) {
        params.set('status', criteria.status);
      }

      return request<VoucherReport>(
        `/accounting/reports/voucher-report?${params.toString()}`,
      );
    },
  });

  const controls = (
    <form
      className="toolbar"
      onSubmit={(event) => {
        event.preventDefault();
        setCriteria({ from, to, type, status });
      }}
    >
      <label className="field">
        <span className="field-label">{t('reports.from')}</span>
        <input
          type="date"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          className="field-input"
        />
      </label>

      <label className="field">
        <span className="field-label">{t('reports.to')}</span>
        <input
          type="date"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          className="field-input"
        />
      </label>

      <label className="field">
        <span className="field-label">{t('reports.voucherType')}</span>
        <SearchSelect
          value={type}
          onChange={setType}
          clearable
          label={t('reports.voucherType')}
          placeholder={t('reports.allTypes')}
          options={Object.entries(TYPE_NAME).map(([value, name]) => ({
            value,
            label: t(`voucherTypes.${name}`),
          }))}
        />
      </label>

      <label className="field">
        <span className="field-label">{t('reports.status')}</span>
        <SearchSelect
          value={status}
          onChange={setStatus}
          clearable
          label={t('reports.status')}
          placeholder={t('reports.allStatuses')}
          options={Object.entries(STATUS_NAME).map(([value, name]) => ({
            value,
            label: t(`voucherStatus.${name}`),
          }))}
        />
      </label>

      <button type="submit" disabled={query.isFetching} className="btn-primary">
        {query.isFetching && <Spinner />}
        {query.isFetching ? t('reports.running') : t('reports.run')}
      </button>
    </form>
  );

  return (
    <>
      <ReportFrame
        title={t('nav.voucherReport')}
        controls={controls}
        query={query}
        banner={
          notice !== null ? (
            <p className="alert-success flex items-center gap-3">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="ms-auto text-xs font-medium underline underline-offset-2"
              >
                {t('common.dismiss')}
              </button>
            </p>
          ) : justPosted === null ? undefined : (
            <p className="alert-success flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{t('vouchers.postedAndListed', { number: justPosted })}</span>

              <Link
                to={ENTRY_PATH[Number(arrivedFrom)] ?? '/accounting/journals/new'}
                className="font-semibold underline underline-offset-2"
              >
                {t('vouchers.enterAnother')}
              </Link>

              <button
                type="button"
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.delete('posted');
                  setParams(next, { replace: true });
                }}
                className="ms-auto text-xs font-medium underline underline-offset-2"
              >
                {t('common.dismiss')}
              </button>
            </p>
          )
        }
      >
        {(data) =>
          data.vouchers.length === 0 ? (
            <EmptyState message={t('reports.noData')} />
          ) : (
            <div className="space-y-4">
              {data.currencies.length > 1 && (
                <p className="alert-warn">{t('cheques.multiCurrency')}</p>
              )}

              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-ink-muted">
                  {t('reports.voucherCount', { count: data.voucherCount })}:
                </span>
                {Object.keys(STATUS_NAME)
                  .map(Number)
                  .filter((value) => countFor(data.countByStatus, value) > 0)
                  .map((value) => (
                    <span key={value} className="flex items-center gap-1">
                      <VoucherStatus status={value} />
                      <span className="tabular-nums">
                        {countFor(data.countByStatus, value)}
                      </span>
                    </span>
                  ))}
              </div>

              <div className="table-wrap table-wrap-tall">
                <table className="table grid-table min-w-[60rem]">
                  <thead>
                    <tr>
                      <th className="text-start">{t('reports.date')}</th>
                      <th className="text-start">{t('reports.voucherNo')}</th>
                      <th className="text-start">{t('reports.voucherType')}</th>
                      <th className="text-start">{t('reports.status')}</th>
                      <th className="text-start">{t('reports.reference')}</th>
                      <th className="text-start">{t('reports.particulars')}</th>
                      <th className="text-end">{t('reports.amount')}</th>
                      <th className="no-print text-end">{t('vouchers.actions')}</th>
                    </tr>
                  </thead>

                  <tbody>
                    {data.vouchers.map((voucher) => (
                      <tr key={voucher.voucherId}>
                        <td className="py-1.5 text-ink-muted whitespace-nowrap">
                          {voucher.date}
                        </td>
                        <td className="py-1.5 font-medium whitespace-nowrap">
                          <VoucherLink
                            voucherId={voucher.voucherId}
                            number={voucher.voucherNumber}
                            className="font-sans font-medium"
                          />
                        </td>
                        <td className="py-1.5 whitespace-nowrap">
                          {t(`voucherTypes.${TYPE_NAME[voucher.type]}`)}
                        </td>
                        <td className="py-1.5">
                          <VoucherStatus status={voucher.status} />
                        </td>
                        <td className="py-1.5 text-ink-muted">
                          <VoucherReference
                            reference={voucher.referenceNumber}
                            origin={voucher.origin}
                          />
                        </td>
                        <td className="min-w-36 py-1.5 text-ink-muted">
                          {voucher.narration ?? ''}
                        </td>
                        <td className="cell-numeric py-1.5">
                          {moneyAlways(voucher.documentAmount)}{' '}
                          <span className="text-ink-subtle">
                            {named.label(voucher.currency)}
                          </span>
                        </td>
                        <td className="no-print py-1.5">
                          <div className="flex justify-end gap-1">
                            {isOpenToChange(voucher) &&
                              can('accounting:voucher:edit') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void navigate(
                                      `${KIND_PATH[kindOf(voucher.type)]}/${voucher.voucherId}`,
                                    )
                                  }
                                  className="row-action row-action-neutral"
                                >
                                  {t('vouchers.edit')}
                                </button>
                              )}
                            {can('accounting:voucher:print') && (
                              <button
                                type="button"
                                onClick={() => setPrintingId(voucher.voucherId)}
                                className="row-action row-action-neutral"
                              >
                                {t('printing.print')}
                              </button>
                            )}
                            {isOpenToChange(voucher) &&
                              can('accounting:voucher:delete') && (
                                <button
                                  type="button"
                                  onClick={() => setCancelling(voucher)}
                                  className="row-action row-action-danger"
                                >
                                  {t('common.cancel')}
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <dl className="panel grid max-w-sm grid-cols-2 gap-x-6 gap-y-1 text-sm">
                <dt className="text-ink-muted">{t('reports.totals')}</dt>
                <dd className="text-end font-mono font-semibold tabular-nums">
                  {named.label(data.currency)} {moneyAlways(data.totalBaseAmount)}
                </dd>
              </dl>
            </div>
          )
        }
      </ReportFrame>

      {printingId && (
        <VoucherPrintDialog voucherId={printingId} onClose={() => setPrintingId(null)} />
      )}

      {cancelling && (
        <VoucherCancelDialog
          voucherId={cancelling.voucherId}
          number={cancelling.voucherNumber}
          onClose={() => setCancelling(null)}
          onCancelled={finished}
        />
      )}
    </>
  );
}
