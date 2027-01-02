import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';

/*
  The one button for where the session works, on a phone or a tablet: the branch named
  in full where two pickers side by side showed four letters each, and the two choices in
  a panel.
*/

let branches: { branchId: string; name: string }[] = [];
let firms: { firmId: string; name: string; branches: { branchId: string }[] }[] = [];

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    request: vi.fn(async (path: string) =>
      path.includes('/firms/mine') ? firms : branches,
    ),
    currentBranchId: () => 'b2',
    currentFirmId: () => 'f1',
    sessionBranchIds: () => branches.map((branch) => branch.branchId),
    sessionFirmIds: () => firms.map((firm) => firm.firmId),
    renewForGrants: async () => false,
  };
});

const { WorkplaceSwitcher } = await import('@/components/WorkplaceSwitcher');
const { request } = await import('@/lib/api');

beforeEach(() => {
  branches = [
    { branchId: 'b1', name: 'Head Office' },
    { branchId: 'b2', name: 'Al Wakra Branch' },
  ];
  firms = [{ firmId: 'f1', name: 'Inspire Trading', branches: [{ branchId: 'b1' }] }];
});

describe('WorkplaceSwitcher', () => {
  it('names the branch in full, and opens both choices in a panel', async () => {
    const user = userEvent.setup();
    renderPage(<WorkplaceSwitcher />);

    const button = await screen.findByRole('button', { name: /Where you work/ });
    expect(button.textContent).toContain('Al Wakra Branch');
    expect(button.getAttribute('aria-expanded')).toBe('false');

    await user.click(button);

    const panel = screen.getByRole('dialog', { name: 'Where you work' });
    const branch = within(panel).getByLabelText('Branch') as HTMLSelectElement;
    expect(branch.value).toBe('b2');
    expect([...branch.options].map((option) => option.text)).toEqual([
      'Head Office',
      'Al Wakra Branch',
    ]);
    // One firm is no choice, so it is not offered.
    expect(within(panel).queryByLabelText('Firm')).toBeNull();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('shows the firm above the branch where there is more than one', async () => {
    firms = [
      ...firms,
      { firmId: 'f2', name: 'Second Firm', branches: [{ branchId: 'b9' }] },
    ];
    renderPage(<WorkplaceSwitcher />);

    const button = await screen.findByRole('button', { name: /Where you work/ });
    expect(button.textContent).toContain('Inspire Trading');
    expect(button.textContent).toContain('Al Wakra Branch');
  });

  it('is not there for someone with one firm and one branch', async () => {
    branches = [{ branchId: 'b2', name: 'Al Wakra Branch' }];
    vi.mocked(request).mockClear();
    const { container } = renderPage(<WorkplaceSwitcher />);

    // Both lists read, and still nothing to choose between.
    await waitFor(() => expect(vi.mocked(request)).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.querySelector('button')).toBeNull();
  });
});
