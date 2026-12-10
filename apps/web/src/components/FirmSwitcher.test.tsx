import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderPage } from '@/test/renderPage';

/*
  The firm and branch named at the top of the menu: the ones the session works in,
  found in the same list the firm picker reads.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async () => [
      {
        firmId: 'f1',
        code: 'MAIN',
        name: 'Inspire Trading',
        branches: [{ branchId: 'b1', name: 'Head Office' }],
      },
      {
        firmId: 'f2',
        code: 'MRSM',
        name: 'Marasim',
        branches: [
          { branchId: 'b8', name: 'Head Office' },
          { branchId: 'b9', name: 'Al Wakra Branch' },
        ],
      },
    ]),
    currentFirmId: () => 'f2',
    currentBranchId: () => 'b9',
  };
});

const { useCurrentWorkplace } = await import('@/components/FirmSwitcher');

function Workplace(): React.JSX.Element {
  const { firm, branch } = useCurrentWorkplace();

  return <p>{firm ? `${firm.name} / ${branch?.name ?? '-'}` : 'not yet'}</p>;
}

describe('useCurrentWorkplace', () => {
  it('names the firm and branch the session works in', async () => {
    renderPage(<Workplace />);

    expect(await screen.findByText('Marasim / Al Wakra Branch')).toBeTruthy();
  });
});
