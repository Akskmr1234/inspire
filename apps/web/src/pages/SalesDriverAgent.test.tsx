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

// Two routes: one driven by Rashid, one with no driver.
const { ROUTES } = vi.hoisted(() => ({
  ROUTES: [
    {
      id: 'r1',
      kind: 2,
      name: 'North van',
      isActive: true,
      driverLedgerId: 'l3',
      driverName: 'Rashid the driver',
    },
    {
      id: 'r2',
      kind: 2,
      name: 'South van',
      isActive: true,
      driverLedgerId: null,
      driverName: null,
    },
  ],
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(async (path: string) => {
      if (path.startsWith('/parties/territories'))
        return path.includes('kind=2') ? ROUTES : [];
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
    const user = userEvent.setup();
    const sale = await openNewSale();

    const driver = await within(sale).findByRole('combobox', { name: 'Driver' });
    const agent = within(sale).getByRole('combobox', { name: 'Agent' });

    const names = async (box: HTMLElement): Promise<string[]> => {
      await user.click(box);
      const offered = (await screen.findAllByRole('option')).map(
        (option) => option.textContent ?? '',
      );
      await user.keyboard('{Escape}');
      return offered;
    };

    const drivers = await names(driver);
    expect(drivers).toContain('Rashid the driver');
    expect(drivers).not.toContain('Noor Agencies');
    const agencies = await names(agent);
    expect(agencies).toContain('Noor Agencies');
    expect(agencies).not.toContain('Rashid the driver');
  });

  it('starts with the driver of the route, until one is chosen by hand', async () => {
    useSettings.setState({ enableDriver: true, enableAgent: false });
    const user = userEvent.setup();
    const sale = await openNewSale();

    const route = await within(sale).findByRole('combobox', { name: 'Route' });
    const driver = await within(sale).findByRole<HTMLInputElement>('combobox', {
      name: 'Driver',
    });
    const choose = async (box: HTMLElement, name: string): Promise<void> => {
      await user.click(box);
      await user.click(await screen.findByRole('option', { name }));
    };
    expect(driver.value).toBe('');

    // Rashid drives the north van, and nobody the south.
    await choose(route, 'North van');
    expect(driver.value).toBe('Rashid the driver');
    await choose(route, 'South van');
    expect(driver.value).toBe('');

    // Chosen by hand, the driver stays whichever route the sale goes on.
    await choose(driver, 'Rashid the driver');
    await choose(route, 'North van');
    await choose(route, 'South van');
    expect(driver.value).toBe('Rashid the driver');
  });

  it('shows only the one switched on', async () => {
    useSettings.setState({ enableDriver: false, enableAgent: true });
    const sale = await openNewSale();

    expect(await within(sale).findByRole('combobox', { name: 'Agent' })).toBeTruthy();
    expect(within(sale).queryByRole('combobox', { name: 'Driver' })).toBeNull();
  });
});
