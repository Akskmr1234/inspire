import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { useSettings } from '@/stores/settings';

/*
  Driver and Agent sit beside the area and route on a sale, each behind its own switch
  in Settings › Sales: a firm that records neither sees neither. The driver is chosen
  from the employees, the agent from the agent master.
*/

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string) => {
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

const { SalesPage } = await import('@/pages/SalesPage');

const initial = useSettings.getState();

afterEach(() => {
  useSettings.setState({
    enableDriver: initial.enableDriver,
    enableAgent: initial.enableAgent,
  });
});

async function openNewSale(): Promise<HTMLElement> {
  setMatchingMedia();
  const user = userEvent.setup();
  renderPage(<SalesPage />, '/sales/invoices');
  await user.click(await screen.findByRole('button', { name: /^New/ }));
  return screen.findByRole('dialog');
}

describe('the driver and agent on a sale', () => {
  it('are not asked for while their switches are off', async () => {
    useSettings.setState({ enableDriver: false, enableAgent: false });
    const sale = await openNewSale();

    expect(within(sale).queryByRole('combobox', { name: 'Driver' })).toBeNull();
    expect(within(sale).queryByRole('combobox', { name: 'Agent' })).toBeNull();
  });

  it('offer the employees as drivers and the agents as agents once switched on', async () => {
    useSettings.setState({ enableDriver: true, enableAgent: true });
    const sale = await openNewSale();

    const driver = await within(sale).findByRole('combobox', { name: 'Driver' });
    const agent = within(sale).getByRole('combobox', { name: 'Agent' });

    const names = (select: HTMLElement): string[] =>
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent ?? '');

    expect(names(driver)).toContain('Rashid the driver');
    expect(names(driver)).not.toContain('Noor Agencies');
    expect(names(agent)).toContain('Noor Agencies');
    expect(names(agent)).not.toContain('Rashid the driver');
  });

  it('shows only the one switched on', async () => {
    useSettings.setState({ enableDriver: false, enableAgent: true });
    const sale = await openNewSale();

    expect(await within(sale).findByRole('combobox', { name: 'Agent' })).toBeTruthy();
    expect(within(sale).queryByRole('combobox', { name: 'Driver' })).toBeNull();
  });
});
