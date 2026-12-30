import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import type { BranchSummary } from '@/lib/branches';

/*
  A warehouse belongs to a branch, or to all of them. Whoever sees the whole firm says
  which; somebody held to some of the branches adds one to a branch of theirs, and leaves
  the firm's default and the branch of one already made as they are.
*/

const sent = vi.fn<(path: string, method: string, body: unknown) => void>();
let whole = true;
let mine: readonly string[] = [];
let branches: readonly BranchSummary[] = [];

const branch = (branchId: string, name: string): BranchSummary => ({
  branchId,
  code: branchId,
  name,
  nameArabic: null,
  isHeadOffice: branchId === 'town',
  isActive: true,
  address: null,
  phone: null,
  email: null,
  userCount: 1,
});

const warehouse = {
  nameArabic: null,
  address: null,
  isActive: true,
  isDefault: false,
  branchId: null,
  branchName: null,
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    seesWholeFirm: () => whole,
    sessionBranchIds: () => mine,
    currentBranchId: () => mine[0] ?? null,
    request: vi.fn(
      async (
        path: string,
        options?: { method?: string; body?: { branchId: string } },
      ) => {
        if (options?.method && options.method !== 'GET') {
          sent(path, options.method, options.body);
          return 'new-id';
        }
        if (path === '/platform/branches') return branches;
        if (path === '/platform/branches/mine') {
          return branches.filter((entry) => mine.includes(entry.branchId));
        }
        if (path.startsWith('/inventory/warehouses')) {
          return [
            {
              ...warehouse,
              id: 'w1',
              code: 'W1',
              name: 'Main store',
              branchId: 'mall',
              branchName: 'Mall',
            },
            { ...warehouse, id: 'w2', code: 'W2', name: 'Shared store' },
          ];
        }
        const fixture = fixtureFor(path);
        if (fixture === undefined) {
          throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
        }
        return fixture;
      },
    ),
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { WarehousesPage } = await import('./WarehousesPage');

const dialog = (): HTMLElement => screen.getByRole('dialog');
const branchField = (): HTMLInputElement =>
  within(dialog()).getByRole<HTMLInputElement>('combobox', { name: /^Branch/ });

/** The warehouse's name, apart from its Arabic one. */
const nameField = (): HTMLElement => within(dialog()).getAllByLabelText(/^Name/)[0]!;

/** The branches the open form offers. */
async function offered(): Promise<readonly string[]> {
  await userEvent.click(branchField());
  return (await screen.findAllByRole('option')).map((option) => option.textContent ?? '');
}

/** Presses the form's own button and answers the question it asks. */
async function press(name: 'Add' | 'Save'): Promise<void> {
  await userEvent.click(within(dialog()).getByRole('button', { name }));
  await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
}

async function openNew(): Promise<void> {
  renderPage(<WarehousesPage />);
  await screen.findByText('Main store');
  await userEvent.click(screen.getByRole('button', { name: 'New warehouse' }));
  await userEvent.type(nameField(), 'Back room');
}

async function openEdit(name: string): Promise<void> {
  renderPage(<WarehousesPage />);
  const row = (await screen.findByText(name)).closest('tr')!;
  await userEvent.click(within(row).getByRole('button', { name: 'Edit' }));
}

beforeEach(() => {
  sent.mockClear();
  branches = [branch('town', 'Town'), branch('mall', 'Mall')];
  whole = true;
  mine = ['town'];
});

describe('a warehouse’s branch, for somebody who sees the whole firm', () => {
  it('is every branch until one is chosen, and is sent as chosen', async () => {
    await openNew();

    await waitFor(() => expect(branchField().value).toBe('Every branch'));
    // All the firm's, though the person works in one of them.
    expect(await offered()).toEqual(['Every branch', 'Town', 'Mall']);

    await userEvent.click(screen.getByRole('option', { name: 'Mall' }));
    await press('Add');

    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0]?.[2]).toMatchObject({
      name: 'Back room',
      branchId: 'mall',
    });
  });

  it('is kept when something else about the warehouse is corrected', async () => {
    await openEdit('Main store');
    await waitFor(() => expect(branchField().value).toBe('Mall'));

    await userEvent.clear(nameField());
    await userEvent.type(nameField(), 'Main shop');
    await press('Save');

    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0]).toEqual([
      '/inventory/Warehouse/w1',
      'PUT',
      { name: 'Main shop', nameArabic: null, address: null, branchId: 'mall' },
    ]);
  });

  it('says so in the list where every branch shares one', async () => {
    renderPage(<WarehousesPage />);

    const row = (await screen.findByText('Shared store')).closest('tr')!;
    expect(within(row).getByText('Every branch')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Make default' })).toBeTruthy();
  });

  it('is not asked for in a firm of one branch', async () => {
    branches = [branch('town', 'Town')];
    await openNew();

    // Once the branches are in, not only while they are on their way.
    await waitFor(() =>
      expect(within(dialog()).queryByRole('combobox', { name: /^Branch/ })).toBeNull(),
    );
    await press('Add');

    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0]?.[2]).toMatchObject({ branchId: null });
  });
});

describe('a warehouse’s branch, for somebody who works in one of them', () => {
  beforeEach(() => {
    whole = false;
    mine = ['mall'];
  });

  it('is theirs, with no other to choose', async () => {
    await openNew();

    await waitFor(() => expect(branchField().value).toBe('Mall'));
    expect(await offered()).toEqual(['Mall']);
    await userEvent.keyboard('{Escape}');
    await press('Add');

    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0]?.[2]).toMatchObject({ branchId: 'mall' });
  });

  it('is shown on one already made, and not theirs to change', async () => {
    await openEdit('Shared store');

    await waitFor(() => expect(branchField().value).toBe('Every branch'));
    expect(branchField().disabled).toBe(true);

    await press('Save');
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0]?.[2]).toMatchObject({ branchId: null });
  });

  it('leaves the firm’s default warehouse to those who see every branch', async () => {
    renderPage(<WarehousesPage />);

    await screen.findByText('Shared store');
    expect(screen.queryByRole('button', { name: 'Make default' })).toBeNull();
  });
});
