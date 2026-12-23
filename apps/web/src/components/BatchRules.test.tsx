import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { BatchNumberInput } from '@/components/BatchPick';
import { DEFAULT_POLICIES, type FirmPolicies } from '@/lib/policies';

/*
  Batch management has two options under it: Auto Batch and Expiry Date. Both are the
  firm's rules rather than this computer's, so the switches save to the server.
*/

const state = vi.hoisted(() => ({ policies: null as unknown, saved: [] as unknown[] }));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    request: vi.fn(
      async (path: string, options?: { method?: string; body?: unknown }) => {
        if (path.startsWith('/settings/policies')) {
          if (options?.method === 'PUT') {
            state.policies = options.body;
            state.saved.push(options.body);
          }
          return state.policies;
        }
        return fixtureFor(path) ?? [];
      },
    ),
  };
});

const { InventorySettings } = await import('@/components/settings/SettingsSections');

const set = (policies: Partial<FirmPolicies>): void => {
  state.policies = { ...DEFAULT_POLICIES, ...policies };
  state.saved = [];
};

beforeEach(() => set({}));

describe('batch management settings', () => {
  it('offers Auto Batch and Expiry Date under batch management', async () => {
    const user = userEvent.setup();
    renderPage(<InventorySettings />);

    const auto = await screen.findByRole<HTMLInputElement>('checkbox', {
      name: /Auto Batch/,
    });
    expect(auto.checked).toBe(true);
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'Expiry date' }).checked,
    ).toBe(true);

    await user.click(auto);
    await waitFor(() =>
      expect(state.saved.at(-1)).toMatchObject({
        batchManagement: true,
        autoBatchNumbers: false,
      }),
    );
  });

  it('leaves both alone while batch management is off', async () => {
    set({ batchManagement: false });
    renderPage(<InventorySettings />);

    await waitFor(() =>
      expect(
        screen.getByRole<HTMLInputElement>('checkbox', { name: /Auto Batch/ }).disabled,
      ).toBe(true),
    );
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'Expiry date' }).disabled,
    ).toBe(true);
  });
});

describe('the batch box on goods coming in', () => {
  const box = (): HTMLInputElement => screen.getByRole('combobox', { name: 'Batch' });
  const input = (
    <BatchNumberInput
      productId="p1"
      warehouseId="w1"
      value=""
      onChange={() => undefined}
    />
  );

  it('may be left blank where batches number themselves', async () => {
    renderPage(input);
    await waitFor(() => expect(box().placeholder).toBe('Auto'));
  });

  it('asks for the number where they do not', async () => {
    set({ autoBatchNumbers: false });
    renderPage(input);
    await waitFor(() => expect(box().placeholder).toBe('Enter batch no.'));
  });
});
