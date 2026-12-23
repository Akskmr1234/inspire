import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Modal, ModalButton } from '@/components/Modal';
import { Spinner } from '@/components/ReportFrame';
import { StatusBadge, type StatusTone } from '@/components/StatusBadge';
import { VoucherPrintDialog } from '@/components/VoucherEditDialog';
import type { ApiError } from '@/lib/api';
import { useCurrency } from '@/lib/currency';
import { listLedgers, type LedgerSummary } from '@/lib/ledgers';
import { money, moneyAlways } from '@/lib/money';
import {
  getVoucher,
  isOpenToChange,
  originPlace,
  VoucherStatus,
  voucherTypeKey,
  type VoucherDetail,
  type VoucherOrigin,
} from '@/lib/vouchers';
import { useSession } from '@/stores/session';

const STATUS: Record<number, { readonly key: string; readonly tone: StatusTone }> = {
  [VoucherStatus.draft]: { key: 'voucherStatus.Draft', tone: 'warn' },
  [VoucherStatus.posted]: { key: 'voucherStatus.Posted', tone: 'success' },
  [VoucherStatus.cancelled]: { key: 'voucherStatus.Cancelled', tone: 'danger' },
};

/** What a voucher type is called, from the number or name the server sends. */
export function VoucherTypeName({
  type,
}: {
  readonly type: number | string | null | undefined;
}): React.JSX.Element {
  const { t } = useTranslation();
  const key = voucherTypeKey(type);

  return <>{key ? t(key) : (type ?? '—')}</>;
}

/**
 * A voucher's number on a report, which opens the voucher.
 *
 * Every report that lists postings ends in a voucher number, and following one is how a
 * reader checks a figure. It opens over the report rather than leaving it, so the place
 * in a long statement is still there when it closes.
 */
export function VoucherLink({
  voucherId,
  number,
  className,
}: {
  readonly voucherId: string;
  readonly number: string;
  readonly className?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);

  return (
    // The dialog is this element's child to React wherever it is drawn, so a click in it
    // would reach the row under the link and open or close that as well.
    <span
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={clsx(
          'print-text font-mono font-semibold whitespace-nowrap text-brand-700 hover:underline dark:text-brand-300',
          className,
        )}
      >
        {number}
      </button>

      {open && <VoucherView voucherId={voucherId} onClose={() => setOpen(false)} />}
    </span>
  );
}

/**
 * What a voucher refers to: the reference typed on it, and the document that wrote it,
 * which opens on its own screen for somebody who may see it there.
 */
export function VoucherReference({
  reference,
  origin,
}: {
  readonly reference: string | null;
  readonly origin: VoucherOrigin | null | undefined;
}): React.JSX.Element {
  const can = useSession((state) => state.can);
  const place = origin ? originPlace(origin) : null;
  const typed = reference && reference !== origin?.number ? reference : null;

  return (
    <>
      {typed}
      {typed && origin && ' · '}
      {origin &&
        (place && can(place.permission) ? (
          <Link to={place.to} className="cell-link">
            {origin.number}
          </Link>
        ) : (
          origin.number
        ))}
    </>
  );
}

/** One voucher as it stands in the books: its lines, who they are against, and its total. */
export function VoucherView({
  voucherId,
  onClose,
}: {
  readonly voucherId: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const named = useCurrency();
  const mayPrint = useSession((state) => state.can)('accounting:voucher:print');
  const [printing, setPrinting] = useState(false);

  const voucher = useQuery<VoucherDetail, ApiError>({
    queryKey: ['voucher', voucherId],
    queryFn: () => getVoucher(voucherId),
  });

  const ledgers = useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers', 'all'],
    queryFn: () => listLedgers(false),
    staleTime: 60 * 1000,
  });

  const byId = useMemo(
    () => new Map((ledgers.data ?? []).map((ledger) => [ledger.ledgerId, ledger])),
    [ledgers.data],
  );

  if (printing) {
    return (
      <VoucherPrintDialog voucherId={voucherId} onClose={() => setPrinting(false)} />
    );
  }

  const data = voucher.data;
  const status = data && STATUS[data.status];
  const typeKey = voucherTypeKey(data?.type);
  const total = data?.lines.reduce((sum, line) => sum + line.debitAmount, 0) ?? 0;

  return (
    <Modal
      title={data?.number ?? '…'}
      {...(typeKey ? { subtitle: t(typeKey) } : {})}
      size="wide"
      onClose={onClose}
    >
      {voucher.isPending && <Spinner />}
      {voucher.isError && (
        <p role="alert" className="alert-error">
          {voucher.error.detail || voucher.error.code}
        </p>
      )}

      {data && (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <Fact label={t('reports.date')}>{data.date}</Fact>
            <Fact label={t('reports.status')}>
              {status && (
                <StatusBadge
                  tone={status.tone}
                  label={t(status.key)}
                  struck={data.status === VoucherStatus.cancelled}
                />
              )}
            </Fact>
            <Fact label={t('reports.reference')}>
              {data.referenceNumber || data.origin ? (
                <VoucherReference reference={data.referenceNumber} origin={data.origin} />
              ) : (
                '—'
              )}
            </Fact>
            <Fact label={t('reports.amount')}>
              <span className="font-mono font-semibold tabular-nums">
                {moneyAlways(total)} {named.label(data.currency)}
              </span>
            </Fact>
            {data.narration && (
              <Fact label={t('vouchers.narration')} wide>
                {data.narration}
              </Fact>
            )}
          </dl>

          {data.origin &&
            data.status !== VoucherStatus.cancelled &&
            !isOpenToChange(data) && (
              <p className="alert-info text-sm">
                {t('vouchers.writtenBy', { document: data.origin.number })}
              </p>
            )}

          <div className="table-wrap">
            <table className="table min-w-[34rem]">
              <thead>
                <tr>
                  <th className="text-start">{t('reports.ledger')}</th>
                  <th className="text-start">{t('vouchers.lineNarration')}</th>
                  <th className="text-end">{t('reports.debit')}</th>
                  <th className="text-end">{t('reports.credit')}</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line) => {
                  const ledger = byId.get(line.ledgerId);

                  return (
                    <tr key={line.lineNumber}>
                      <td>
                        {ledger ? (
                          <>
                            <span className="font-mono text-xs text-ink-muted">
                              {ledger.code}
                            </span>{' '}
                            <span className="font-medium">{ledger.name}</span>
                          </>
                        ) : (
                          '…'
                        )}
                      </td>
                      <td className="text-ink-muted">{line.narration ?? ''}</td>
                      <td className="cell-numeric">{money(line.debitAmount)}</td>
                      <td className="cell-numeric">{money(line.creditAmount)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>{t('reports.totals')}</td>
                  <td className="cell-numeric">{moneyAlways(total)}</td>
                  <td className="cell-numeric">
                    {moneyAlways(
                      data.lines.reduce((sum, line) => sum + line.creditAmount, 0),
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      <div className="form-actions">
        <ModalButton onClick={onClose}>{t('common.close')}</ModalButton>
        {mayPrint && (
          <ModalButton
            shortcut="print"
            disabled={!data}
            onClick={() => setPrinting(true)}
          >
            {t('printing.print')}
          </ModalButton>
        )}
      </div>
    </Modal>
  );
}

function Fact({
  label,
  wide = false,
  children,
}: {
  readonly label: string;
  readonly wide?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className={clsx('min-w-0', wide && 'col-span-full')}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-ink">{children}</dd>
    </div>
  );
}
