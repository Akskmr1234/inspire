import { afterEach, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';

/*
  The materials a run used are filled in from the bill of materials of what it made. A
  bill that could not be read left them as they were and said nothing, as though the
  button did not work.
*/

const { bill } = vi.hoisted(() => ({ bill: { reads: false } }));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      const clean = path.split('?')[0] ?? path;
      const summary = {
        id: 'b1',
        productId: 'p1',
        productCode: 'P-0001',
        productName: 'A4 copier paper',
        outputQuantity: 10,
        componentCount: 1,
        isActive: true,
      };
      if (clean === '/inventory/boms') return [summary];
      if (clean === '/inventory/boms/b1') {
        if (!bill.reads) {
          throw new actual.ApiError(0, 'Http.Unreachable', 'You are offline.');
        }
        return { summary, components: [{ productId: 'p1', quantity: 5 }] };
      }
      const fixture = fixtureFor(path);
      if (clean === '/inventory/products') {
        return (fixture as object[]).map((row) => ({ ...row, tracksBatches: false }));
      }
      if (fixture === undefined) {
        throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
      }
      return fixture;
    }),
  };
});

const { ProductionPage } = await import('@/pages/ProductionPage');

afterEach(() => {
  bill.reads = false;
});

it('says why the materials could not be filled in from the bill', async () => {
  const user = userEvent.setup();
  renderPage(<ProductionPage />, '/inventory/production');

  await user.click(await screen.findByRole('button', { name: /^New/ }));
  await screen.findByRole('button', { name: 'Fill from BOM' });
  const [made, used] = screen.getAllByRole('table').slice(-2);
  const product = await within(made!).findByRole('combobox', { name: /Product/ });
  await user.click(product);
  await user.click(await screen.findByRole('option', { name: /A4 copier paper/ }));
  await user.type(within(made!).getByLabelText(/^Quantity/), '20');

  const fill = screen.getByRole('button', { name: 'Fill from BOM' });
  await user.click(fill);
  expect((await screen.findByRole('alert')).textContent).toContain('You are offline.');

  bill.reads = true;
  await user.click(fill);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  // Twenty of what a bill for ten takes five of.
  expect((within(used!).getByLabelText(/^Quantity/) as HTMLInputElement).value).toBe(
    '10',
  );
});
