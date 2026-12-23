import { Fragment } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Dated } from '@/components/Dated';
import { Spinner } from '@/components/ReportFrame';
import type { ApiError } from '@/lib/api';
import { EditDocumentKind } from '@/lib/approvals';
import { useChargeSetup, type ChargeSetup } from '@/lib/charges';
import { listMaster, type WarehouseSummary } from '@/lib/inventory';
import { listLedgers, type LedgerSummary } from '@/lib/ledgers';
import { TerritoryKind, useTerritories, type TerritorySummary } from '@/lib/places';
import { moneyAlways } from '@/lib/money';
import { listProducts, type ProductSummary } from '@/lib/products';
import {
  purchaseChanges,
  salesChanges,
  voucherChanges,
  type Change,
  type Names,
  type PurchaseProposal,
  type SalesProposal,
  type VoucherProposal,
} from '@/lib/proposedChanges';
import { getPurchaseInvoice, type PurchaseInvoiceDetail } from '@/lib/purchase';
import { getSalesInvoice, type SalesInvoiceDetail } from '@/lib/sales';
import { getVoucher, type VoucherDetail } from '@/lib/vouchers';

/** The document a held change is about, whichever kind it is. */
const useSale = (id: string): UseQueryResult<SalesInvoiceDetail, ApiError> =>
  useQuery({ queryKey: ['approval-sale', id], queryFn: () => getSalesInvoice(id) });

const usePurchase = (id: string): UseQueryResult<PurchaseInvoiceDetail, ApiError> =>
  useQuery({
    queryKey: ['approval-purchase', id],
    queryFn: () => getPurchaseInvoice(id),
  });

const useVoucher = (id: string): UseQueryResult<VoucherDetail, ApiError> =>
  useQuery({ queryKey: ['voucher', id], queryFn: () => getVoucher(id) });

/**
 * Whose document a held change is about, its date and what it comes to: rows for the
 * description list at the head of the window. Asked to approve a cancellation, somebody
 * was shown a number and a reason and nothing of what they would be cancelling.
 */
export function DocumentFacts({
  kind,
  documentId,
}: {
  readonly kind: number;
  readonly documentId: string;
}): React.JSX.Element | null {
  switch (kind) {
    case EditDocumentKind.salesInvoice:
      return <SaleFacts id={documentId} />;
    case EditDocumentKind.purchaseInvoice:
      return <PurchaseFacts id={documentId} />;
    case EditDocumentKind.voucher:
      return <VoucherFacts id={documentId} />;
    default:
      return null;
  }
}

function SaleFacts({ id }: { readonly id: string }): React.JSX.Element | null {
  const { t } = useTranslation();
  const sale = useSale(id).data;
  const ledgers = useLedgers().data;

  return sale && ledgers ? (
    <Facts
      rows={[
        [t('sales.customer'), accountName(ledgers)(sale.customerLedgerId)],
        [t('sales.date'), sale.date],
        [t('sales.total'), `${moneyAlways(sale.header.total)} ${sale.currency}`],
      ]}
    />
  ) : null;
}

function PurchaseFacts({ id }: { readonly id: string }): React.JSX.Element | null {
  const { t } = useTranslation();
  const purchase = usePurchase(id).data;
  const ledgers = useLedgers().data;

  return purchase && ledgers ? (
    <Facts
      rows={[
        [t('purchase.supplier'), accountName(ledgers)(purchase.supplierLedgerId)],
        [t('purchase.date'), purchase.date],
        [t('sales.total'), `${moneyAlways(purchase.header.total)} ${purchase.currency}`],
      ]}
    />
  ) : null;
}

function VoucherFacts({ id }: { readonly id: string }): React.JSX.Element | null {
  const { t } = useTranslation();
  const voucher = useVoucher(id).data;
  const total = voucher?.lines.reduce((sum, line) => sum + line.debitAmount, 0) ?? 0;

  return voucher ? (
    <Facts
      rows={[
        [t('approvals.date'), voucher.date],
        [t('sales.total'), `${moneyAlways(total)} ${voucher.currency}`],
      ]}
    />
  ) : null;
}

function Facts({
  rows,
}: {
  readonly rows: readonly (readonly [string, string])[];
}): React.JSX.Element {
  return (
    <>
      {rows.map(([name, value]) => (
        <Fragment key={name}>
          <dt className="text-ink-muted">{name}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </>
  );
}

interface ProposedChangesProps {
  readonly kind: number;
  readonly documentId: string;
  /** The change as it was sent: the whole document as it would be. */
  readonly proposal: unknown;
}

/**
 * What a held correction would alter: what the document says now beside what it would say.
 *
 * Nothing at all where the document cannot be read, since the lines as they would be are
 * shown under this either way.
 */
export function ProposedChanges({
  kind,
  documentId,
  proposal,
}: ProposedChangesProps): React.JSX.Element | null {
  switch (kind) {
    case EditDocumentKind.salesInvoice:
      return <SaleChanges id={documentId} proposal={proposal as SalesProposal} />;
    case EditDocumentKind.purchaseInvoice:
      return <PurchaseChanges id={documentId} proposal={proposal as PurchaseProposal} />;
    case EditDocumentKind.voucher:
      return <VoucherChanges id={documentId} proposal={proposal as VoucherProposal} />;
    default:
      return null;
  }
}

function SaleChanges({
  id,
  proposal,
}: {
  readonly id: string;
  readonly proposal: SalesProposal;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const document = useSale(id);
  const { names, ready } = useGoodsNames(useChargeSetup('sales'), [
    ...useTerritories(TerritoryKind.area),
    ...useTerritories(TerritoryKind.route),
  ]);

  if (document.isError) return null;
  if (!document.data || !ready) return <Spinner />;

  return <ChangeList changes={salesChanges(document.data, proposal, names, t)} />;
}

function PurchaseChanges({
  id,
  proposal,
}: {
  readonly id: string;
  readonly proposal: PurchaseProposal;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const document = usePurchase(id);
  const { names, ready } = useGoodsNames(useChargeSetup('purchase'), []);

  if (document.isError) return null;
  if (!document.data || !ready) return <Spinner />;

  return <ChangeList changes={purchaseChanges(document.data, proposal, names, t)} />;
}

function VoucherChanges({
  id,
  proposal,
}: {
  readonly id: string;
  readonly proposal: VoucherProposal;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const document = useVoucher(id);
  const ledgers = useLedgers();

  if (document.isError) return null;
  if (!document.data || ledgers.isLoading) return <Spinner />;

  return (
    <ChangeList
      changes={voucherChanges(document.data, proposal, accountName(ledgers.data), t)}
    />
  );
}

/** Every account, withdrawn ones too: a document may name one that has gone since. */
const useLedgers = (): UseQueryResult<readonly LedgerSummary[], ApiError> =>
  useQuery({
    queryKey: ['ledgers', 'all'],
    queryFn: () => listLedgers(false),
    staleTime: 60_000,
  });

const accountName =
  (ledgers: readonly LedgerSummary[] | undefined) =>
  (id: string): string =>
    ledgers?.find((ledger) => ledger.ledgerId === id)?.name ?? id;

/** The names a sale's or a purchase's change is read by, once they have all arrived. */
function useGoodsNames(
  charges: readonly ChargeSetup[] | undefined,
  places: readonly TerritorySummary[],
): { readonly names: Names; readonly ready: boolean } {
  const ledgers = useLedgers();
  const products = useQuery<readonly ProductSummary[], ApiError>({
    queryKey: ['products', 'picker'],
    queryFn: () => listProducts('', '', false),
  });
  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });

  const names: Names = {
    account: accountName(ledgers.data),
    product: (id) => {
      const product = products.data?.find((candidate) => candidate.id === id);
      return product ? `${product.code} — ${product.description}` : id;
    },
    warehouse: (id) =>
      warehouses.data?.find((candidate) => candidate.id === id)?.name ?? id,
    place: (id) => places.find((candidate) => candidate.id === id)?.name ?? id,
    adds: (id) =>
      charges?.find((candidate) => candidate.ledgerId === id)?.isAddition ?? true,
  };

  return {
    names,
    ready: !ledgers.isLoading && !products.isLoading && !warehouses.isLoading,
  };
}

function ChangeList({
  changes,
}: {
  readonly changes: readonly Change[];
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{t('approvals.whatChanges')}</h3>
      {changes.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('approvals.nothingChanges')}</p>
      ) : (
        <div className="overflow-x-auto sm:rounded-xl sm:border sm:border-line">
          <table className="line-table">
            <thead className="bg-surface-2">
              <tr>
                <th className="px-3 py-2 text-start">{t('approvals.item')}</th>
                <th className="px-3 py-2 text-start">{t('approvals.now')}</th>
                <th className="px-3 py-2 text-start">{t('approvals.proposed')}</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((change, index) => (
                <tr key={index} className="border-t border-line align-top">
                  <td data-label={t('approvals.item')} className="px-3 py-2">
                    {change.what}
                  </td>
                  <td
                    data-label={t('approvals.now')}
                    className="px-3 py-2 text-ink-muted"
                  >
                    <Dated>{change.now || '—'}</Dated>
                  </td>
                  <td
                    data-label={t('approvals.proposed')}
                    className="px-3 py-2 font-medium"
                  >
                    <Dated>{change.proposed || '—'}</Dated>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
