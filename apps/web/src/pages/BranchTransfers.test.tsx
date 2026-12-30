import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { StockTransferStatus, type StockTransferDetail } from '@/lib/stockTransfers';

/*
  A transfer between two branches, seen from each end. The branch the goods leave agrees
  to the request and sends them; the one they go to takes them in. Either may ask, and
  either may take the request back.
*/

const sent = vi.fn<(path: string, body: unknown) => void>();
const asked: string[] = [];
let whole = false;
let mine: readonly string[] = [];
let status: number = StockTransferStatus.requested;

const godown = (id: string, name: string, branch: string | null): object => ({
  id,
  code: id,
  name,
  nameArabic: null,
  branchId: branch,
  branchName: branch,
  address: null,
  isDefault: false,
  isActive: true,
});

/** Two branches with a godown each, one they share, and one since withdrawn. */
const GODOWNS = [
  godown('town-store', 'Town store', 'Town'),
  godown('mall-store', 'Mall store', 'Mall'),
  godown('port-store', 'Port store', 'Port'),
  godown('shared-store', 'Shared store', null),
  { ...godown('old-store', 'Old store', 'Mall'), isActive: false },
];

/** Goods the Mall asked the Town for. */
const request = (): StockTransferDetail => ({
  summary: {
    id: 'r1',
    number: 'ST-1',
    date: '2026-12-23',
    fromWarehouseId: 'town-store',
    fromWarehouseName: 'Town store',
    toWarehouseId: 'mall-store',
    toWarehouseName: 'Mall store',
    status,
    lineCount: 1,
    requestedQuantity: 3,
    dispatchedQuantity: 0,
    narration: null,
    dispatchNumber: null,
    receiptNumber: null,
  },
  reason: null,
  createdAtUtc: '2026-12-23T08:00:00Z',
  decidedAtUtc: null,
  dispatchDocumentId: null,
  dispatchedAtUtc: null,
  receiptDocumentId: null,
  receivedAtUtc: null,
  lines: [],
});

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    seesWholeFirm: () => whole,
    sessionBranchIds: () => mine,
    currentBranchId: () => mine[0] ?? null,
    request: vi.fn(
      async (path: string, options?: { method?: string; body?: unknown }) => {
        if (options?.method === 'POST') {
          sent(path, options.body);
          return { stockTransferRequestId: 'r1', number: 'ST-1', status };
        }
        asked.push(path);
        if (path.startsWith('/inventory/warehouses')) {
          // The server's own rule: only a transfer asks for the other branches' godowns.
          return path.includes('everyBranch=true')
            ? GODOWNS
            : GODOWNS.filter(
                (row) =>
                  (row as { branchId: string | null }).branchId === null ||
                  whole ||
                  mine.includes((row as { branchId: string }).branchId),
              );
        }
        if (path.startsWith('/inventory/stock-transfers/r1')) return request();
        if (path.startsWith('/inventory/stock-transfers')) return [request().summary];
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

const { StockTransfersPage } = await import('./StockTransfersPage');

/** What the person is offered to do with the request, once it is open. */
async function steps(): Promise<readonly string[]> {
  renderPage(<StockTransfersPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'ST-1' }));
  await screen.findByRole('button', { name: 'Back' });

  return [
    'Edit request',
    'Approve',
    'Reject',
    'Cancel request',
    'Dispatch',
    'Receive',
  ].filter((name) => screen.queryByRole('button', { name }) !== null);
}

const dialog = (): HTMLElement => screen.getByRole('dialog');

/** What a box of the open form offers, each with the line beneath it. */
async function offered(name: RegExp): Promise<readonly string[]> {
  await userEvent.click(within(dialog()).getByRole('combobox', { name }));
  const options = (await screen.findAllByRole('option')).map(
    (option) => option.textContent ?? '',
  );
  await userEvent.keyboard('{Escape}');
  return options;
}

async function choose(box: RegExp, option: RegExp): Promise<void> {
  await userEvent.click(within(dialog()).getByRole('combobox', { name: box }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

beforeEach(() => {
  sent.mockClear();
  asked.length = 0;
  whole = false;
  mine = ['Town'];
  status = StockTransferStatus.requested;
});

describe('a transfer request, from each end', () => {
  it('is agreed to or turned down by the branch the goods leave', async () => {
    expect(await steps()).toEqual([
      'Edit request',
      'Approve',
      'Reject',
      'Cancel request',
    ]);
  });

  it('is only changed or taken back by the branch that wants them', async () => {
    mine = ['Mall'];
    expect(await steps()).toEqual(['Edit request', 'Cancel request']);
  });

  it('is sent by the one and taken in by the other', async () => {
    status = StockTransferStatus.approved;
    expect(await steps()).toEqual(['Reject', 'Cancel request', 'Dispatch']);
  });

  it('has nothing for the sender to do once the goods are on the road', async () => {
    status = StockTransferStatus.dispatched;
    expect(await steps()).toEqual([]);
  });

  it('is received by the branch they are going to', async () => {
    mine = ['Mall'];
    status = StockTransferStatus.dispatched;
    expect(await steps()).toEqual(['Receive']);
  });

  it('is all of it for somebody who sees the whole firm', async () => {
    whole = true;
    mine = ['Port'];
    expect(await steps()).toEqual([
      'Edit request',
      'Approve',
      'Reject',
      'Cancel request',
    ]);
  });
});

describe('asking for goods', () => {
  async function openNew(): Promise<void> {
    renderPage(<StockTransfersPage />);
    await screen.findByRole('button', { name: 'ST-1' });
    await userEvent.click(screen.getByRole('button', { name: 'New request' }));
  }

  it('can ask any branch, which is named beneath each of its warehouses', async () => {
    await openNew();

    expect(await offered(/^From warehouse/)).toEqual([
      'Mall storeMall',
      'Port storePort',
      'Shared store',
    ]);
    // Delivered to the branch's own to start with, which is why it is not above.
    expect(
      within(dialog()).getByRole<HTMLInputElement>('combobox', { name: /^To warehouse/ })
        .value,
    ).toBe('Town store');
  });

  it('needs one end in a branch of theirs', async () => {
    await openNew();
    await choose(/^From warehouse/, /^Mall store/);
    await choose(/^To warehouse/, /^Port store/);

    await userEvent.click(within(dialog()).getByRole('button', { name: 'Send request' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));

    expect(
      await within(dialog()).findByText(
        /One of the two warehouses has to be in a branch/,
      ),
    ).toBeTruthy();
    expect(sent).not.toHaveBeenCalled();
  });

  it('does not ask what another branch has on its shelves', async () => {
    await openNew();
    await choose(/^From warehouse/, /^Mall store/);
    await choose(/^To warehouse/, /^Shared store/);
    // A godown they share is theirs to look into.
    await choose(/^From warehouse/, /^Town store/);

    const looked = (id: string): boolean =>
      asked.some((path) => path.includes('stock') && path.includes(`=${id}`));
    await waitFor(() => expect(looked('town-store')).toBe(true));
    expect(looked('mall-store')).toBe(false);
  });
});

describe('a direct transfer', () => {
  it('leaves a warehouse of one’s own, for any branch', async () => {
    renderPage(<StockTransfersPage />);
    await screen.findByRole('button', { name: 'ST-1' });
    await userEvent.click(screen.getByRole('button', { name: 'Direct transfer' }));

    expect(await offered(/^Warehouse/)).toEqual(['Town store', 'Shared store']);
    await waitFor(async () =>
      expect(await offered(/^To warehouse/)).toEqual([
        'Mall storeMall',
        'Port storePort',
        'Shared store',
      ]),
    );
  });
});
