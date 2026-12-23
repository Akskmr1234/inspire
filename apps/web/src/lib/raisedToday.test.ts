import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { billJobCard } from '@/lib/jobCards';
import { convertPurchaseOrder, convertSalesOrder } from '@/lib/orders';
import { inspectRma, refundRma, replaceRma } from '@/lib/rmas';
import { getCustomerAccount } from '@/lib/sales';
import { invoiceDeliveryNote, invoiceReceiptNote } from '@/lib/stock';

/*
  What is raised from another document is dated the day it is where the person sits. Left
  out, the server has only its own clock to go by, and past midnight in Doha it is still
  yesterday there: a bill raised from an order was dated the day before the order.
*/

const { request } = vi.hoisted(() => ({
  request: vi.fn(async (..._sent: unknown[]) => ({})),
}));

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request,
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2027, 0, 1, 0, 30));
  request.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

it.each<[string, () => Promise<unknown>]>([
  ['a sale from an order', () => convertSalesOrder('o1')],
  ['a purchase from an order', () => convertPurchaseOrder('o1')],
  ['a sale from a delivery note', () => invoiceDeliveryNote('n1')],
  ['a purchase from a receipt note', () => invoiceReceiptNote('n1', 'INV-1')],
  ['a job card’s bill', () => billJobCard('j1', null)],
  ['a refund', () => refundRma('r1', null)],
  ['a replacement', () => replaceRma('r1', 'w1', null)],
])('dates %s today', async (_what, raise) => {
  await raise();

  expect(request.mock.calls[0]?.[1]).toMatchObject({ body: { date: '2027-01-01' } });
});

it('dates what was found on a return, and reads an account, as at today', async () => {
  await inspectRma('r1', 1, null);
  await getCustomerAccount('c1');

  expect(request.mock.calls[0]?.[1]).toMatchObject({ body: { on: '2027-01-01' } });
  expect(request.mock.calls[1]?.[0]).toBe('/sales/customers/c1/account?asAt=2027-01-01');
});

it('keeps a date that was chosen', async () => {
  await convertSalesOrder('o1', { date: '2026-12-20' });
  await billJobCard('j1', null, { date: '2026-12-20' });

  for (const call of request.mock.calls) {
    expect(call[1]).toMatchObject({ body: { date: '2026-12-20' } });
  }
});
