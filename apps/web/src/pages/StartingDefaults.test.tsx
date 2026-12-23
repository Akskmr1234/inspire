import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  What a new document starts with. Settings name the firm's usual supplier, customer and
  warehouse. The supplier was never read, the warehouse only by some screens, and a record
  that had since gone was filled in all the same - a choice the form's own list did not
  have, which the server then refused.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  /** The fixture's record with others like it, each under an id and name of its own. */
  const withOthers = (path: string, others: readonly object[]): readonly object[] => {
    const [first] = fixtureFor(path) as readonly object[];
    return [first!, ...others.map((other) => ({ ...first, ...other }))];
  };

  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      const clean = path.split('?')[0] ?? path;
      if (clean === '/purchase/suppliers') {
        return withOthers(clean, [
          { supplierId: 'su2', code: 'S-300', name: 'Doha Wholesale' },
        ]);
      }
      if (clean === '/sales/customers') {
        return withOthers(clean, [
          { customerId: 'cu2', code: 'C-2000', name: 'Al Noor Stores' },
        ]);
      }
      if (clean === '/inventory/warehouses') {
        return withOthers(clean, [
          { id: 'm2', code: 'SHOP', name: 'Shop floor', isDefault: false },
        ]);
      }
      if (clean === '/inventory/brands') {
        return withOthers(clean, [
          { id: 'b0', code: 'PRIMARY', name: 'Primary', isPrimary: true },
        ]);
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

const { PurchasePage } = await import('@/pages/PurchasePage');
const { PurchaseDocumentKind } = await import('@/lib/purchase');
const { SalesPage } = await import('@/pages/SalesPage');
const { ProductsPage } = await import('@/pages/ProductsPage');
const { ServiceSaleEntryPage } = await import('@/pages/ServiceSalesPage');
const { StockEntry } = await import('@/pages/StockOperationsPage');
const { StockDocumentType } = await import('@/lib/stock');

const before = useSettings.getState();

beforeEach(() => {
  setMatchingMedia();
});

afterEach(() => {
  useSettings.setState(before);
});

async function openNew(page: React.JSX.Element): Promise<HTMLElement> {
  const user = userEvent.setup();
  renderPage(page, '/');
  await user.click((await screen.findAllByRole('button', { name: /^New/ }))[0]!);

  return screen.findByRole('dialog');
}

/** Who or what a box says is chosen. */
const chosen = (within_: HTMLElement, name: RegExp): string =>
  within(within_).getByRole<HTMLInputElement>('combobox', { name }).value;

/** Long enough for the lists to arrive, for a box that ought to stay as it is. */
const settled = (): Promise<unknown> =>
  waitFor(() => new Promise((resolve) => setTimeout(resolve, 60)));

describe('the supplier a new purchase starts with', () => {
  it('is the one chosen in Settings', async () => {
    useSettings.setState({ defaultSupplierId: 'su2' });
    const entry = await openNew(<PurchasePage />);

    await waitFor(() => expect(chosen(entry, /^Supplier/)).toContain('Doha Wholesale'));
  });

  it('is left to be chosen where Settings name nobody, or somebody who has gone', async () => {
    useSettings.setState({ defaultSupplierId: 'gone' });
    const entry = await openNew(<PurchasePage />);

    await settled();
    expect(chosen(entry, /^Supplier/)).toBe('');
  });

  it('is left to be chosen on a return, which goes to whoever sent the goods', async () => {
    useSettings.setState({ defaultSupplierId: 'su2' });
    const entry = await openNew(<PurchasePage kind={PurchaseDocumentKind.return} />);

    await settled();
    expect(chosen(entry, /^Supplier/)).toBe('');
  });
});

describe('the customer a new sale starts with', () => {
  it('is the one chosen in Settings', async () => {
    useSettings.setState({ defaultCustomerId: 'cu2' });
    const entry = await openNew(<SalesPage />);

    await waitFor(() => expect(chosen(entry, /^Customer/)).toContain('Al Noor Stores'));
  });

  it('is left to be chosen where the one in Settings has gone', async () => {
    useSettings.setState({ defaultCustomerId: 'gone' });
    const entry = await openNew(<SalesPage />);

    await settled();
    expect(chosen(entry, /^Customer/)).toBe('');
  });

  it('is the same one on a service sale', async () => {
    useSettings.setState({ defaultCustomerId: 'cu2' });
    renderPage(
      <Routes>
        <Route path="/service/sales/new" element={<ServiceSaleEntryPage />} />
      </Routes>,
      '/service/sales/new',
    );

    await waitFor(() =>
      expect(chosen(document.body, /^Customer account/)).toContain('Al Noor Stores'),
    );
  });
});

describe('the brand a new product starts with', () => {
  it('is the one chosen in Settings', async () => {
    useSettings.setState({ defaultBrandId: 'm1' });
    const form = await openNew(<ProductsPage />);

    await waitFor(() => expect(chosen(form, /^Brand/)).toContain('A master record'));
  });

  it('is the Primary one where the one in Settings has gone', async () => {
    useSettings.setState({ defaultBrandId: 'gone' });
    const form = await openNew(<ProductsPage />);

    await waitFor(() => expect(chosen(form, /^Brand/)).toContain('Primary'));
  });
});

describe('the warehouse a new stock document starts in', () => {
  const warehouse = (id: string, name: string, isDefault: boolean): never =>
    ({ id, code: id, name, isDefault, isActive: true, address: null }) as never;

  /** A material issue, over a main store that is the master's default and a shop. */
  const enter = (): void => {
    renderPage(
      <StockEntry
        warehouses={[
          warehouse('m1', 'Main store', true),
          warehouse('m2', 'Shop floor', false),
        ]}
        lockedType={StockDocumentType.materialIssue}
        busy={false}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />,
      '/',
    );
  };

  it('is the one chosen in Settings, as on a sale', async () => {
    useSettings.setState({ preferredWarehouseId: 'm2' });
    enter();

    expect(chosen(document.body, /^Warehouse/)).toContain('Shop floor');
  });

  it('is the master’s default where the one in Settings has gone', async () => {
    useSettings.setState({ preferredWarehouseId: 'gone' });
    enter();

    expect(chosen(document.body, /^Warehouse/)).toContain('Main store');
  });
});
