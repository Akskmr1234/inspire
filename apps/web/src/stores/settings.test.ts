import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
  Each firm keeps its own settings, but a browser remembers the ones it last read. The
  first time a firm is opened it has none of its own, and it once took whatever the
  browser held: another firm's cash account, customer and currency along with the rest.
*/

const { FIRMS, here } = vi.hoisted(() => ({
  FIRMS: [
    { firmId: 'f1', baseCurrency: 'QAR' },
    { firmId: 'f2', baseCurrency: 'KWD' },
    { firmId: 'f3', baseCurrency: 'TND' },
  ],
  here: { firm: 'f2', held: null as string | null },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    currentFirmId: () => here.firm,
    request: vi.fn(async (path: string) =>
      path === '/platform/firms/mine' ? FIRMS : { value: here.held },
    ),
  };
});

const { useSettings } = await import('@/stores/settings');
const { request } = await import('@/lib/api');

/** What was sent to be kept as the firm's settings. */
function kept(): Record<string, unknown> | null {
  const put = vi
    .mocked(request)
    .mock.calls.find(
      ([, options]) => (options as { method?: string } | undefined)?.method === 'PUT',
    );
  const value = (put?.[1] as { body: { value: string } } | undefined)?.body.value;
  return value ? (JSON.parse(value) as Record<string, unknown>) : null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(request).mockClear();
  localStorage.clear();
  here.firm = 'f2';
  here.held = null;
  // Local first: putting back a firm's settings would save them as that firm's.
  useSettings.setState({ sync: 'local' });
  useSettings.getState().reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('opening a firm that has no settings of its own yet', () => {
  it('works as the last firm did, with its own money and none of its records', async () => {
    localStorage.setItem('erp.settings.firm', 'f1');
    useSettings.setState({
      enableDriver: true,
      salesRoundTo: 0.25,
      primaryDefaultsApplied: true,
      defaultCashLedgerId: 'cash-of-f1',
      defaultCustomerId: 'customer-of-f1',
      currencyCode: 'QAR',
      currencySymbol: 'ر.ق',
      onlinePaymentTypes: [
        { id: 'gp', name: 'GPay', ledgerId: 'bank-of-f1', active: true },
      ],
    });

    await useSettings.getState().hydrate();
    await vi.advanceTimersByTimeAsync(1000);

    const settings = useSettings.getState();
    expect(settings).toMatchObject({
      sync: 'firm',
      enableDriver: true,
      salesRoundTo: 0.25,
      primaryDefaultsApplied: false,
      defaultCashLedgerId: '',
      defaultCustomerId: '',
      country: 'KW',
      currencyCode: 'KWD',
      decimals: 3,
      onlinePaymentTypes: [{ id: 'gp', name: 'GPay', ledgerId: '', active: true }],
    });
    // Kept as this firm's from now on.
    expect(kept()).toMatchObject({ currencyCode: 'KWD', defaultCashLedgerId: '' });
    expect(localStorage.getItem('erp.settings.firm')).toBe('f2');
  });

  it('shows as many decimals as its currency has, listed in Settings or not', async () => {
    here.firm = 'f3';
    await useSettings.getState().hydrate();

    expect(useSettings.getState()).toMatchObject({ decimals: 3, currencyCode: '' });
  });

  it('keeps what this browser was set up with, where it was for no other firm', async () => {
    useSettings.setState({ defaultCashLedgerId: 'cash-of-f2', currencyCode: 'KWD' });
    await useSettings.getState().hydrate();

    expect(useSettings.getState().defaultCashLedgerId).toBe('cash-of-f2');
  });
});

it('takes a firm’s own settings as they were saved', async () => {
  localStorage.setItem('erp.settings.firm', 'f1');
  useSettings.setState({ defaultCashLedgerId: 'cash-of-f1', enableDriver: true });
  here.held = JSON.stringify({ defaultCashLedgerId: 'cash-of-f2', decimals: 2 });

  await useSettings.getState().hydrate();
  await vi.advanceTimersByTimeAsync(1000);

  expect(useSettings.getState()).toMatchObject({
    defaultCashLedgerId: 'cash-of-f2',
    decimals: 2,
    enableDriver: false,
  });
  expect(kept()).toBeNull();
});
