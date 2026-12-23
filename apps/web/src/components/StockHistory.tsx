import { useState } from 'react';
export { PageTabs } from '@/components/PageTabs';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { DataGrid, type GridColumn } from '@/components/DataGrid';
import { ReportFrame } from '@/components/ReportFrame';
import { SearchSelect } from '@/components/SearchSelect';
import type { ApiError } from '@/lib/api';
import { listMaster, type WarehouseSummary } from '@/lib/inventory';
import { moneyAlways } from '@/lib/money';
import { useGodownColumns, useGodownsOn } from '@/stores/settings';
import {
  fetchStockHistory,
  StockDocumentStatus,
  StockDocumentType,
  type StockHistoryRow,
} from '@/lib/stock';
import { today as currentDay } from '@/lib/dates';
import { quantityText } from '@/lib/quantity';

/**
 * The history of stock corrections, line by line: what the system held before, what
 * it held after, and the difference, with the reason given.
 *
 * Read from the stock ledger rather than recomputed, so the figures are the ones the
 * moment the line posted - not today's balance, which has moved on since.
 */
export function StockHistoryTable({
  kind,
  title,
}: {
  readonly kind: number;
  readonly title: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const godownsOn = useGodownsOn();

  const today = currentDay();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [warehouseId, setWarehouseId] = useState('');

  const query = useQuery<readonly StockHistoryRow[], ApiError>({
    queryKey: ['stock-history', kind, from, to, warehouseId],
    queryFn: () => fetchStockHistory(kind, from, to, warehouseId),
  });

  const warehouses = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', false],
    queryFn: () => listMaster<WarehouseSummary>('warehouses', false),
  });

  const columns: readonly GridColumn<StockHistoryRow>[] = [
    { key: 'date', header: t('stock.date'), value: (row) => row.date },
    {
      key: 'number',
      header: t('stock.number'),
      value: (row) => row.number,
      // The document behind the line: who entered it, the units it names, and Cancel.
      render: (row) => (
        <Link
          to={`/inventory/stock?open=${row.documentId}`}
          className={clsx(
            'cell-link',
            row.status === StockDocumentStatus.cancelled && 'line-through',
          )}
        >
          {row.number}
        </Link>
      ),
    },
    {
      key: 'type',
      header: t('stock.type'),
      value: (row) =>
        row.type === StockDocumentType.physicalVerification
          ? t('stock.typeVerification')
          : row.type === StockDocumentType.damagedStock
            ? t('stock.typeDamaged')
            : t('stock.typeAdjustment'),
      hiddenByDefault: true,
    },
    { key: 'warehouse', header: t('stock.warehouse'), value: (row) => row.warehouseName },
    { key: 'code', header: t('history.code'), value: (row) => row.productCode },
    { key: 'product', header: t('stock.product'), value: (row) => row.productName },
    {
      key: 'batch',
      header: t('stock.batch'),
      value: (row) => row.batchNumber ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'previous',
      header: t('history.previous'),
      value: (row) => row.previousQuantity,
      numeric: true,
      render: (row) => quantityText(row.previousQuantity),
    },
    {
      key: 'actual',
      header: t('history.actual'),
      value: (row) => row.actualQuantity,
      numeric: true,
      render: (row) => quantityText(row.actualQuantity),
    },
    {
      key: 'adjusted',
      header: t('history.adjusted'),
      value: (row) => row.adjustedQuantity,
      numeric: true,
      render: (row) => (
        <span
          className={clsx(
            row.adjustedQuantity > 0 && 'text-emerald-700 dark:text-emerald-300',
            row.adjustedQuantity < 0 && 'text-red-700 dark:text-red-300',
          )}
        >
          {row.adjustedQuantity > 0 ? '+' : ''}
          {quantityText(row.adjustedQuantity)} {row.stockUnitCode}
        </span>
      ),
    },
    {
      key: 'value',
      header: t('stock.value'),
      value: (row) => row.value,
      numeric: true,
      render: (row) => moneyAlways(row.value),
      requiredPermission: 'inventory:report:view',
    },
    { key: 'reason', header: t('history.reason'), value: (row) => row.reason ?? '' },
    {
      key: 'status',
      header: t('stock.status'),
      value: (row) =>
        row.status === StockDocumentStatus.cancelled
          ? t('stock.statusCancelled')
          : t('stock.statusPosted'),
      hiddenByDefault: true,
    },
  ];
  const shown = useGodownColumns(columns);

  const controls = (
    <div className="toolbar">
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
      <label className={godownsOn ? 'field' : 'hidden'}>
        <span className="field-label">{t('stock.warehouse')}</span>
        <SearchSelect
          value={warehouseId}
          onChange={setWarehouseId}
          clearable
          label={t('stock.warehouse')}
          placeholder={t('stock.allWarehouses')}
          options={(warehouses.data ?? [])
            .filter((warehouse) => !warehouse.isTransit)
            .map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))}
        />
      </label>
    </div>
  );

  return (
    <ReportFrame title={title} controls={controls} query={query}>
      {(rows) => (
        <DataGrid
          gridKey={`stock-history-${kind}`}
          rows={rows}
          columns={shown}
          rowKey={(row) => `${row.documentId}-${row.productId}-${row.batchNumber ?? ''}`}
          emptyMessage={t('history.none')}
        />
      )}
    </ReportFrame>
  );
}
