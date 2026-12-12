import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';

/*
  An area or a route has a driver, chosen from the firm's employees: shown in the list,
  and sent with the area or route when it is saved.
*/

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
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (path.startsWith('/parties/territories') && options?.method === 'POST')
        return 'r3';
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

const { TerritoriesPage } = await import('./TerritoriesPage');
const { request } = await import('@/lib/api');

describe('a route’s driver', () => {
  it('is listed, and chosen from the employees when a route is added', async () => {
    const user = userEvent.setup();
    renderPage(<TerritoriesPage />);

    await user.click(await screen.findByRole('tab', { name: 'Routes' }));
    expect(await screen.findByText('Rashid the driver')).toBeTruthy();
    expect(screen.getAllByText('No driver').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: /New route/ }));
    const form = await screen.findByRole('dialog');
    await user.type(within(form).getByLabelText(/^Name/), 'East van');

    await user.click(within(form).getByRole('combobox', { name: 'Driver' }));
    const options = screen
      .getAllByRole('option')
      .map((option) => option.textContent ?? '');
    expect(options.some((option) => option.includes('Rashid the driver'))).toBe(true);
    // Only employees drive: the agent is not offered.
    expect(options.some((option) => option.includes('Noor Agencies'))).toBe(false);
    await user.click(screen.getByRole('option', { name: /Rashid the driver/ }));

    await user.click(within(form).getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Yes' }));

    await waitFor(() =>
      expect(vi.mocked(request)).toHaveBeenCalledWith(
        '/parties/territories',
        expect.objectContaining({
          method: 'POST',
          body: { kind: 2, name: 'East van', driverLedgerId: 'l3' },
        }),
      ),
    );
  });
});
