import { screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NeedsAttention } from '@/components/NeedsAttention';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import { setMatchingMedia } from '@/test/setup';

/*
  A salesman may look an account up and not see what is in it. The chart of accounts asked
  for every balance anyway, and the dashboard for four lists behind screens they do not have.
*/

const { asked } = vi.hoisted(() => ({ asked: [] as string[] }));

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request: vi.fn(async (path: string) => {
    asked.push(path.split('?')[0] ?? path);
    return fixtureFor(path) ?? [];
  }),
}));

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { LedgersPage } = await import('@/pages/LedgersPage');

beforeEach(() => {
  asked.length = 0;
  setMatchingMedia();
});

it('lists the accounts, without balances, for somebody who may not read the reports', async () => {
  renderPage(<LedgersPage />, '/', ['accounting:ledger:view']);

  expect((await screen.findAllByRole('row')).length).toBeGreaterThan(1);
  expect(asked).toContain('/accounting/ledgers');
  expect(asked).not.toContain('/accounting/reports/trial-balance');
  expect(screen.queryByRole('button', { name: 'Statement' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'New group' })).toBeNull();
});

it('does not offer the groups, nor ask for them, where only a list may be read', async () => {
  renderPage(<LedgersPage />, '/', ['inventory:product:view']);

  expect((await screen.findAllByRole('row')).length).toBeGreaterThan(1);
  expect(asked).not.toContain('/accounting/account-groups');
  expect(screen.queryByRole('button', { name: 'Groups' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Flat Grid' })).toBeNull();
});

it('counts what is waiting only on screens the user has', async () => {
  renderPage(<NeedsAttention />, '/', ['sales:order:view']);

  await waitFor(() => expect(asked).toEqual(['/sales/orders']));
});
