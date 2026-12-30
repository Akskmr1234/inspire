import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UseQueryResult } from '@tanstack/react-query';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { ReportFrame } from '@/components/ReportFrame';
import { StockDocumentType } from '@/lib/stock';
import { useSettings } from '@/stores/settings';
import type { ApiError } from '@/lib/api';

/*
  What somebody held to some of a firm's branches is told, and what a branch starts with:
  a report covers their branches only, so it says which; and each branch may have a
  warehouse of its own for its documents to start in.
*/

let whole = true;
let mine: readonly string[] = [];
let branches: readonly { branchId: string; name: string }[] = [];
const asked = vi.fn<(path: string) => void>();

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    seesWholeFirm: () => whole,
    sessionBranchIds: () => mine,
    currentBranchId: () => mine[0] ?? null,
    currentFirmId: () => 'f1',
    request: vi.fn(async (path: string) => {
      asked(path);
      if (path === '/platform/firms/mine') {
        return [
          {
            firmId: 'f1',
            name: 'Gulf Trading',
            branches: branches.map((branch) => ({ ...branch, isActive: true })),
          },
        ];
      }
      if (path.startsWith('/inventory/warehouses')) {
        return [
          { id: 'main', code: 'MAIN', name: 'Main store', isDefault: true },
          { id: 'mall', code: 'MALL', name: 'Mall store', isDefault: false },
        ].map((entry) => ({ ...entry, isActive: true, address: null, branchId: null }));
      }
      if (path.startsWith('/accounting/vouchers')) {
        return { vouchers: [], voucherCount: 0, totalBaseAmount: 0 };
      }
      return fixtureFor(path) ?? [];
    }),
  };
});

const { InventorySettings } = await import('@/components/settings/SettingsSections');
const { ServiceSalesPage } = await import('@/pages/ServiceSalesPage');
const { StockEntry } = await import('@/pages/StockOperationsPage');
const { ReceiptListPage } = await import('@/pages/VoucherListPage');

const before = useSettings.getState();

beforeEach(() => {
  setMatchingMedia();
  whole = true;
  mine = ['town', 'mall'];
  branches = [
    { branchId: 'town', name: 'Town' },
    { branchId: 'mall', name: 'Mall' },
    { branchId: 'port', name: 'Port' },
  ];
  asked.mockClear();
});

afterEach(() => {
  useSettings.setState(before);
});

const answered = {
  isPending: false,
  isError: false,
  isFetching: false,
  data: { rows: 2 },
  error: null,
  refetch: vi.fn(),
} as unknown as UseQueryResult<{ rows: number }, ApiError>;

const report = (firmWide = false): React.JSX.Element => (
  <ReportFrame title="Day book" query={answered} firmWide={firmWide}>
    {(data) => <p>{data.rows} rows</p>}
  </ReportFrame>
);

describe('a report', () => {
  it('names the branches it covers for somebody who sees only those', async () => {
    whole = false;
    renderPage(report());

    expect((await screen.findAllByText(/Town, Mall/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Port/)).toBeNull();
  });

  it('names none for somebody who sees them all, and asks for nothing to find out', () => {
    renderPage(report());

    expect(screen.getByText('2 rows')).toBeTruthy();
    expect(screen.queryByText(/Town/)).toBeNull();
    expect(asked).not.toHaveBeenCalledWith('/platform/firms/mine');
  });

  it('names none over a list that every branch shares', async () => {
    whole = false;
    renderPage(report(true));

    await waitFor(() => expect(asked).toHaveBeenCalledWith('/platform/firms/mine'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText(/Town/)).toBeNull();
  });
});

it.each([
  ['receipts', <ReceiptListPage key="r" />],
  ['service sales', <ServiceSalesPage key="s" />],
])('the list of %s names the branches it covers too', async (_list, page) => {
  whole = false;
  renderPage(page);

  expect(await screen.findByText('Town, Mall')).toBeTruthy();
});

describe('the warehouse a branch starts with', () => {
  const picker = (): Promise<HTMLInputElement> =>
    screen.findByRole<HTMLInputElement>('combobox', {
      name: /Default warehouse of Town/,
    });

  it('is chosen for the branch worked in, leaving the others’ alone', async () => {
    const user = userEvent.setup();
    useSettings.setState({ preferredWarehouseByBranch: { port: 'main' } });
    renderPage(<InventorySettings />);

    await user.click(await picker());
    await user.click(await screen.findByRole('option', { name: /Mall store/ }));

    expect(useSettings.getState().preferredWarehouseByBranch).toEqual({
      port: 'main',
      town: 'mall',
    });
  });

  it('is not asked for in a firm of one branch', async () => {
    branches = [{ branchId: 'town', name: 'Town' }];
    renderPage(<InventorySettings />);

    await waitFor(() => expect(asked).toHaveBeenCalledWith('/platform/firms/mine'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByRole('combobox', { name: /Default warehouse of/ })).toBeNull();
  });

  it('is where that branch’s documents start', () => {
    useSettings.setState({ preferredWarehouseByBranch: { town: 'mall' } });
    const godown = (id: string, name: string, isDefault: boolean): never =>
      ({ id, code: id, name, isDefault, isActive: true, address: null }) as never;

    renderPage(
      <StockEntry
        warehouses={[
          godown('main', 'Main store', true),
          godown('mall', 'Mall store', false),
        ]}
        lockedType={StockDocumentType.materialIssue}
        busy={false}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByRole<HTMLInputElement>('combobox', { name: /^Warehouse/ }).value,
    ).toContain('Mall store');
  });
});
