import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderPage } from '@/test/renderPage';

/*
  The dashboard for somebody no dashboard was given to: most people, until the firm
  shares one with their role. They still have the charts their role may read, and the
  screen still says which it is.
*/

const NO_CHARTS = {
  asAt: '2026-12-22',
  currency: 'QAR',
  dailySales: null,
  months: null,
  paymentModes: null,
  topProducts: null,
  topCategories: null,
  receivables: null,
};

let charts: object = NO_CHARTS;
let dashboards: () => Promise<unknown> = () => Promise.resolve({ dashboards: [] });

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      if (path === '/dashboards') return dashboards();
      return path.includes('chart') ? charts : { items: [], rows: [], totalCount: 0 };
    }),
  };
});

const { ApiError } = await import('@/lib/api');
const { DashboardPage } = await import('@/pages/DashboardPage');

beforeEach(() => {
  charts = NO_CHARTS;
  dashboards = () => Promise.resolve({ dashboards: [] });
});

describe('DashboardPage with no dashboard given', () => {
  it('shows the charts under its own name, without saying anything is missing', async () => {
    charts = {
      ...NO_CHARTS,
      paymentModes: [
        { mode: 2, amount: 600, bills: 6 },
        { mode: 1, amount: -100, bills: 1 },
      ],
    };
    renderPage(<DashboardPage />, '/dashboard', ['sales:invoice:view']);

    expect(
      await screen.findByRole('heading', { name: 'How customers paid' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.queryByText('No dashboard assigned.')).toBeNull();
    // Refunds on credit are no part of what came in: cash is all of it, not 120%.
    expect(screen.getByText('100%')).toBeTruthy();
    // And only the way to screens this reader may open.
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/sales/invoices',
    ]);
  });

  it('says there is none where there is nothing else to show', async () => {
    renderPage(<DashboardPage />, '/dashboard', ['inventory:product:view']);

    expect(await screen.findByText('No dashboard assigned.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says why when they could not be read, rather than that there are none', async () => {
    dashboards = () =>
      Promise.reject(
        new ApiError(503, 'Server.Unavailable', 'The server did not answer.'),
      );
    renderPage(<DashboardPage />, '/dashboard', ['inventory:product:view']);

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'The server did not answer.',
      ),
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('No dashboard assigned.')).toBeNull();
  });
});
