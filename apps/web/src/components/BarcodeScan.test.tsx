import { beforeEach, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import type { ProductSummary } from '@/lib/products';

/*
  A code the server is asked about. With the connection gone the till said there was no
  such product, or for a barcode said nothing at all, and the goods went out unbilled.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, request: vi.fn() };
});

const { BarcodeScan } = await import('@/components/BarcodeScan');
const { ApiError, request } = await import('@/lib/api');

const onScan = vi.fn<(product: ProductSummary) => number>();
const onScanUnits = vi.fn(() => ({ code: 'T400', added: 1 }));

beforeEach(() => {
  onScan.mockReset().mockReturnValue(1);
  onScanUnits.mockClear();
  vi.mocked(request).mockReset();
});

/** Scans a code into a till that sells by serial number too. */
async function scan(code: string): Promise<void> {
  const user = userEvent.setup();
  renderPage(<BarcodeScan products={[]} onScan={onScan} onScanUnits={onScanUnits} />);
  await user.type(screen.getByRole('textbox'), `${code}{Enter}`);
}

it('says which code could not be looked up, and why', async () => {
  vi.mocked(request).mockRejectedValue(
    new ApiError(0, 'Http.Unreachable', 'Could not reach the server.'),
  );
  await scan('6291041500213');

  expect((await screen.findByRole('status')).textContent).toBe(
    '6291041500213: Could not reach the server.',
  );
  expect(onScan).not.toHaveBeenCalled();
});

it('goes on to the products where the person may not look up serial numbers', async () => {
  const product = (fixtureFor('/inventory/products') as readonly ProductSummary[])[0];
  vi.mocked(request).mockImplementation(async (path) => {
    if (path.includes('/serials/find')) throw new ApiError(403, 'Auth.Forbidden', '');
    return [product];
  });
  await scan('6291041500213');

  expect((await screen.findByRole('status')).textContent).toContain(product?.code);
  expect(onScan).toHaveBeenCalledWith(product);
});
