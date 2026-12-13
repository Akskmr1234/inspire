import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import type { TaxRate } from '@/lib/taxRates';

/*
  The Primary warehouse and tax rate are offered wherever one is chosen, but kept out
  of their master lists: only the firm's own records are listed there.
*/

const { WAREHOUSES, RATES } = vi.hoisted(() => {
  const warehouse = {
    nameArabic: null,
    branchId: null,
    branchName: null,
    address: null,
    isActive: true,
  };
  const rate = { nameArabic: null, isActive: true, isDefault: false };
  return {
    WAREHOUSES: [
      {
        ...warehouse,
        id: 'w1',
        code: '10001',
        name: 'Primary',
        isDefault: true,
        isPrimary: true,
      },
      { ...warehouse, id: 'w2', code: '10000', name: 'Main store', isDefault: false },
    ],
    RATES: [
      {
        ...rate,
        id: 't1',
        code: '10001',
        name: 'Primary',
        percentage: 0,
        isPrimary: true,
      },
      {
        ...rate,
        id: 't2',
        code: 'VAT-5',
        name: 'VAT 5%',
        percentage: 5,
        isDefault: true,
      },
    ],
  };
});

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'POST') return 'new-id';
      if (path.startsWith('/inventory/warehouses')) return WAREHOUSES;
      if (path.startsWith('/inventory/tax-rates')) return RATES;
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

const { WarehousesPage } = await import('./WarehousesPage');
const { TaxRatesPage } = await import('./TaxRatesPage');
const { TaxRateForm } = await import('@/components/TaxRateForm');

describe('the Primary records', () => {
  it('are left out of the warehouse list', async () => {
    renderPage(<WarehousesPage />);
    expect(await screen.findByText('Main store')).toBeTruthy();
    expect(screen.queryByText('Primary')).toBeNull();
  });

  it('are left out of the tax rate list', async () => {
    renderPage(<TaxRatesPage />);
    expect(await screen.findByText('VAT 5%')).toBeTruthy();
    expect(screen.queryByText('Primary')).toBeNull();
  });

  it('do not stop a nought per cent rate of the firm’s own', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    renderPage(
      <TaxRateForm rates={RATES as readonly TaxRate[]} run={run} busy={false} />,
    );

    const form = screen.getByRole('button', { name: /add|save/i }).closest('form')!;
    await user.type(
      within(form).getAllByRole('textbox', { name: /^name/i })[0]!,
      'Exempt',
    );
    await user.type(within(form).getByLabelText(/percentage/i), '0');
    await user.click(within(form).getByRole('button', { name: /add|save/i }));

    expect(screen.queryByText(/Already used by/)).toBeNull();
    expect(run).toHaveBeenCalled();
  });

  it('still stop a rate another of the firm’s own carries', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    renderPage(
      <TaxRateForm rates={RATES as readonly TaxRate[]} run={run} busy={false} />,
    );

    const form = screen.getByRole('button', { name: /add|save/i }).closest('form')!;
    await user.type(
      within(form).getAllByRole('textbox', { name: /^name/i })[0]!,
      'VAT again',
    );
    await user.type(within(form).getByLabelText(/percentage/i), '5');
    await user.click(within(form).getByRole('button', { name: /add|save/i }));

    expect(screen.getByText('Already used by VAT 5%.')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
  });
});
