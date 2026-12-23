import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import '@/i18n';
import { today } from '@/lib/dates';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  What a job card's bill says was paid. A job marked Cash used to raise a bill saying Cash
  with nothing received, so posting it left the whole of it owed.
*/

const { CARD } = vi.hoisted(() => ({
  CARD: {
    summary: {
      id: 'j1',
      number: 'JC/1',
      date: '2026-12-22',
      customerName: 'Noura',
      mobile: '55512345',
      itemName: 'Phone',
      brandName: null,
      modelNumber: null,
      serialNumber: null,
      fault: null,
      technicianName: null,
      estimatedOn: null,
      estimatedCharge: 0,
      amount: 25,
      status: 1,
      salesInvoiceId: null,
      salesInvoiceNumber: null,
      salesInvoiceStatus: null,
      chargeTotal: 0,
    },
    warehouseId: 'm1',
    warehouseName: 'Main',
    customerLedgerId: 'cu1',
    customerLedgerName: 'Noura',
    customer: {
      name: 'Noura',
      mobile: '55512345',
      alternateMobile: null,
      email: null,
      addressLine1: null,
      addressLine2: null,
    },
    referenceNumber: null,
    paymentMode: 2,
    device: {
      itemName: 'Phone',
      brandName: null,
      modelNumber: null,
      colour: null,
      serialNumber: null,
      accessories: null,
    },
    work: {
      serviceType: null,
      fault: null,
      problem: null,
      remarks: null,
      notes: null,
      estimatedOn: null,
      estimatedTime: null,
      estimatedCharge: 0,
    },
    salesmanLedgerId: null,
    technicianLedgerId: null,
    stages: {
      processing: null,
      ready: null,
      notReady: null,
      informed: null,
      delivered: null,
      dead: null,
    },
    cancellationReason: null,
    lines: [
      {
        productId: 'p1',
        productCode: 'P-0001',
        productName: 'A4 copier paper',
        stockUnitCode: 'BOX',
        quantity: 1,
        rate: 25,
        amount: 25,
        remarks: null,
        isStocked: true,
        tracksBatches: false,
        batchId: null,
        batchNumber: null,
      },
    ],
    mode: null,
    charges: null,
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  const account = (ledgerId: string, kind: number): object => ({
    ledgerId,
    code: ledgerId,
    name: ledgerId,
    kind,
    groupCode: '1110',
    isActive: true,
  });

  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const clean = path.split('?')[0] ?? path;
      if (options?.method === 'PUT') return undefined;
      if (clean.endsWith('/sales-invoice')) {
        return { salesInvoiceId: 'i1', number: 'SL/1', total: 25 };
      }
      if (clean === '/service/job-cards') return [CARD.summary];
      if (clean === '/service/job-cards/j1') return CARD;
      if (clean === '/accounting/ledgers') {
        return [
          account('till', 2),
          account('safe', 2),
          account('qnb', 3),
          account('cbq', 3),
        ];
      }
      const fixture = fixtureFor(path);
      if (fixture === undefined) {
        throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
      }
      return fixture;
    }),
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { JobCardsPage } = await import('@/pages/ServicePage');
const { ServiceSaleEntryPage } = await import('@/pages/ServiceSalesPage');
const { request } = await import('@/lib/api');

/** What the bill was asked to say was paid. */
async function billed(mode: string): Promise<unknown> {
  const user = userEvent.setup();
  renderPage(<JobCardsPage />, '/?open=j1');

  await user.click(await screen.findByLabelText('Payment'));
  await user.click(await screen.findByRole('option', { name: mode }));
  await user.click(screen.getByRole('button', { name: 'Raise sales invoice' }));

  return askedFor();
}

/** What the bill was asked for with, once it has been. */
const askedFor = (): Promise<unknown> =>
  waitFor(() => {
    const call = vi
      .mocked(request)
      .mock.calls.find(([path]) => path === '/service/job-cards/j1/sales-invoice');
    if (!call) throw new Error('No bill was asked for yet');
    return (call[1] as { body: unknown }).body;
  });

beforeEach(() => {
  vi.mocked(request).mockClear();
  setMatchingMedia();
  useSettings.setState({
    defaultCashLedgerId: 'safe',
    defaultBankLedgerId: '',
    onlinePaymentTypes: [],
  });
});

describe('the bill of a job', () => {
  it("is paid in full into the firm's cash account where the job is paid in cash", async () => {
    expect(await billed('Cash')).toEqual({
      customerLedgerId: null,
      date: today(),
      paidInFull: true,
      receivedIntoLedgerId: 'safe',
    });
  });

  it('goes to a bank for a card, the first there is where none is chosen', async () => {
    expect(await billed('Card')).toMatchObject({
      paidInFull: true,
      receivedIntoLedgerId: 'qnb',
    });
  });

  it('goes where the one way of paying online settles, and says which it was', async () => {
    useSettings.setState({
      onlinePaymentTypes: [
        { id: 'o1', name: 'Fawran', ledgerId: 'cbq', active: true } as never,
      ],
    });

    expect(await billed('Online')).toMatchObject({
      paidInFull: true,
      receivedIntoLedgerId: 'cbq',
      onlinePaymentType: 'Fawran',
    });
  });

  it('is left owed where the job is on credit', async () => {
    expect(await billed('Credit')).toEqual({ customerLedgerId: null, date: today() });
  });

  it('carries the date of the service sale it was entered on', async () => {
    const user = userEvent.setup();
    renderPage(
      <Routes>
        <Route path="/service/sales/:jobCardId" element={<ServiceSaleEntryPage />} />
      </Routes>,
      '/service/sales/j1',
    );

    await user.click(await screen.findByRole('button', { name: /^Save & bill/ }));

    expect(await askedFor()).toMatchObject({ date: '2026-12-22' });
  });
});
