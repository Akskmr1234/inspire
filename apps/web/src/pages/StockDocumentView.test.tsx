import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import type { StockDocumentDetail, StockDocumentLineView } from '@/lib/stock';

/*
  A stock document opened from its list. Its lines had a column for everything a line can
  carry, most of them empty; and the reason a damaged stock entry cannot be saved without
  was nowhere on it.
*/

const LINE: StockDocumentLineView = {
  id: 'l1',
  lineNumber: 1,
  productId: 'p1',
  productCode: 'P-0001',
  productDescription: 'A4 copier paper',
  unitId: 'u1',
  unitCode: 'BOX',
  quantity: 2,
  stockQuantity: 2,
  stockUnitCode: 'BOX',
  rate: 0,
  remarks: null,
  batchId: null,
  batchNumber: null,
  expiresOn: null,
};

const DOCUMENT: StockDocumentDetail = {
  id: 'sd1',
  number: 'GRN-1',
  type: 2,
  date: '2026-08-04',
  warehouseId: 'w1',
  warehouseName: 'Main warehouse',
  destinationWarehouseId: null,
  destinationWarehouseName: null,
  referenceNumber: null,
  narration: null,
  status: 2,
  currency: 'AED',
  cancellationReason: null,
  lines: [LINE],
  movements: [
    {
      productCode: 'P-0001',
      warehouseName: 'Main warehouse',
      quantity: 2,
      unitCost: 4,
      value: 8,
      balanceQuantity: 12,
      balanceAverageCost: 4,
      batchNumber: null,
    },
  ],
};

const shown = vi.hoisted(() => ({ document: null as unknown }));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string) =>
      path.startsWith('/inventory/stock/documents/')
        ? shown.document
        : (fixtureFor(path) ?? []),
    ),
  };
});

const { StockOperationsPage } = await import('@/pages/StockOperationsPage');

async function open(document: Partial<StockDocumentDetail>): Promise<void> {
  shown.document = { ...DOCUMENT, ...document };
  renderPage(<StockOperationsPage />, '/');
  await userEvent.setup().click(await screen.findByRole('button', { name: 'GRN-1' }));
  await screen.findByRole('heading', { name: /GRN-1/ });
}

const headings = (table: number): readonly (string | null)[] =>
  within(screen.getAllByRole('table')[table]!)
    .getAllByRole('columnheader')
    .map((cell) => cell.textContent);

beforeEach(() => setMatchingMedia());

describe('a stock document opened from its list', () => {
  it('has no column its lines say nothing in', async () => {
    await open({});

    expect(headings(0)).toEqual(['#', 'Product', 'Quantity', 'Unit', 'In stock units']);
    expect(headings(1)).not.toContain('Batch');
  });

  it('has the rate, batch and remarks of a line that has them', async () => {
    await open({
      lines: [
        LINE,
        {
          ...LINE,
          id: 'l2',
          lineNumber: 2,
          rate: 4,
          batchNumber: 'A001',
          expiresOn: '2027-01-01',
          remarks: 'Top shelf',
        },
      ],
    });

    expect(headings(0).slice(-3)).toEqual(['Rate', 'Batch', 'Remarks']);
    // The line without any has empty cells: no rate of nought, and no batch.
    const [, first, second] = within(screen.getAllByRole('table')[0]!).getAllByRole(
      'row',
    );
    expect(
      within(first!)
        .getAllByRole('cell')
        .slice(-3)
        .map((cell) => cell.textContent),
    ).toEqual(['', '', '']);
    expect(second!.textContent).toContain('A001');
    expect(second!.textContent).toContain('Top shelf');
  });

  it('says what it was entered with: its reference and the reason for it', async () => {
    await open({ type: 6, referenceNumber: 'CLAIM-7', narration: 'Water leak' });

    expect(screen.getByText('CLAIM-7')).toBeTruthy();
    expect(screen.getByText('Water leak')).toBeTruthy();
  });
});
