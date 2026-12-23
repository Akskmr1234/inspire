import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  A scanner types a code and presses Enter, one after the other. On the sales screen a
  code that was not found stayed in the box, so the next one was typed onto the end of it
  and was not found either; and with the server out of reach, there and on the service
  sale, a product was said not to exist.
*/

const { shelf } = vi.hoisted(() => ({ shelf: { answers: true } }));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      const clean = path.split('?')[0] ?? path;
      const searched = new URLSearchParams(path.split('?')[1]).get('search');
      if (!shelf.answers && (clean.includes('serials/find') || searched)) {
        throw new actual.ApiError(0, 'Http.Unreachable', 'Could not reach the server.');
      }
      if (clean.includes('serials/find')) {
        const number = new URLSearchParams(path.split('?')[1]).get('number') ?? '';
        const unit = (status: number): object => ({
          serialNumberId: `s-${status}`,
          number,
          productId: 'p1',
          productCode: 'P-0001',
          productDescription: 'A4 copier paper',
          batchNumber: null,
          status,
          warehouseId: 'm1',
          warehouseName: 'Main warehouse',
          unitCost: 2.5,
          receivedOn: null,
          issuedOn: null,
          warrantyUntil: null,
          isUnderWarranty: false,
        });
        if (number === 'IMEI-1' || number === 'IMEI-2') return [unit(1)];
        if (number === 'IMEI-SOLD') return [unit(2)];
        return [];
      }
      const fixture = fixtureFor(path);
      if (clean === '/inventory/products') {
        const all = (fixture as object[]).map((row) => ({
          ...row,
          tracksBatches: false,
          tracksSerialNumbers: true,
        }));
        return searched ? [] : all;
      }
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

const { SalesPage } = await import('@/pages/SalesPage');
const { ServiceSaleEntryPage } = await import('@/pages/ServiceSalesPage');

beforeEach(() => {
  setMatchingMedia('(min-width: 640px)', '(min-width: 1024px)');
  shelf.answers = true;
  useSettings.setState({ sync: 'local', enableSerialNumbers: true });
});

afterEach(() => {
  useSettings.setState({ sync: 'local' });
  useSettings.getState().reset();
});

const box = (): HTMLInputElement =>
  screen.getByPlaceholderText('Scan barcode / code') as HTMLInputElement;

/** Scans a code, and answers what is said of it. */
async function scan(code: string): Promise<string> {
  await userEvent.type(box(), `${code}{Enter}`);
  return waitFor(() => {
    const said = screen
      .getAllByRole('status')
      .map((status) => status.textContent ?? '')
      .find((text) => text.includes(code));
    if (!said) throw new Error(`Nothing is said of ${code}`);
    return said;
  });
}

/** What the first line of the bill holds. */
const quantity = (): string =>
  (screen.getAllByLabelText(/^(Quantity|Qty)/)[0] as HTMLInputElement).value;

it('is emptied by a code that is not found, for the next one', async () => {
  renderPage(<SalesPage />, '/sales/invoices');
  await userEvent.click(await screen.findByRole('button', { name: /^New/ }));
  await screen.findByPlaceholderText('Scan barcode / code');

  expect(await scan('NOPE')).toBe('"NOPE" not found');
  expect(box().value).toBe('');

  expect(await scan('P-0001')).toBe('Added P-0001 (Qty: 1)');
  expect(quantity()).toBe('1');
});

it('adds the very unit a serial number names, and only one there is to sell', async () => {
  renderPage(<SalesPage />, '/sales/invoices');
  await userEvent.click(await screen.findByRole('button', { name: /^New/ }));
  await screen.findByPlaceholderText('Scan barcode / code');

  expect(await scan('IMEI-SOLD')).toBe('IMEI-SOLD not in stock here.');
  expect(await scan('IMEI-1')).toBe('Added P-0001 · IMEI-1 (Qty: 1)');
  expect(await scan('IMEI-2')).toBe('Added P-0001 · IMEI-2 (Qty: 2)');
  expect(await scan('IMEI-1')).toContain('IMEI-1');
  expect(quantity()).toBe('2');
});

it('says that a code could not be looked up, not that there is no such product', async () => {
  renderPage(<SalesPage />, '/sales/invoices');
  await userEvent.click(await screen.findByRole('button', { name: /^New/ }));
  await screen.findByPlaceholderText('Scan barcode / code');

  shelf.answers = false;
  expect(await scan('IMEI-1')).toBe('IMEI-1: Could not reach the server.');
});

it('answers the same on a service sale', async () => {
  renderPage(<ServiceSaleEntryPage />, '/service/sales/new');
  await screen.findByPlaceholderText('Scan barcode / code');

  expect(await scan('P-0001')).toBe('Added P-0001 (Qty: 1)');
  expect(await scan('P-0001')).toBe('Added P-0001 (Qty: 2)');
  expect(await scan('NOPE')).toBe('"NOPE" not found');
  shelf.answers = false;
  expect(await scan('OTHER')).toBe('OTHER: Could not reach the server.');
  expect(within(document.body).queryByText('No product with that code.')).toBeNull();
});
