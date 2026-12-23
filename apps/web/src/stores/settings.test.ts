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
  here: {
    firm: 'f2',
    held: null as string | null,
    tax: null as { regime: number; stateCode: string | null } | null,
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    currentFirmId: () => here.firm,
    request: vi.fn(async (path: string) => {
      if (path === '/platform/firms/mine') return FIRMS;
      if (path === '/settings/tax') return here.tax ?? {};
      return { value: here.held };
    }),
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
  here.tax = null;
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

describe('the tax the firm’s books charge', () => {
  const GST = { regime: 2, stateCode: '32' };

  it('is what the screens go by, where nobody chose it in Settings', async () => {
    here.held = JSON.stringify({ taxRegime: 1, taxRates: [0, 5], defaultTaxRate: 5 });
    here.tax = GST;
    await useSettings.getState().hydrate();

    expect(useSettings.getState()).toMatchObject({
      taxRegime: 2,
      firmStateCode: '32',
      defaultTaxRate: 18,
    });
    expect(useSettings.getState().taxRates).toContain(18);
  });

  it('does not undo a tax chosen in Settings, or tax switched off there', async () => {
    here.tax = { regime: 1, stateCode: null };
    here.held = JSON.stringify({ taxRegime: 2, firmStateCode: '33', taxRates: [0, 12] });
    await useSettings.getState().hydrate();
    expect(useSettings.getState()).toMatchObject({
      taxRegime: 2,
      firmStateCode: '33',
      taxRates: [0, 12],
    });

    here.tax = GST;
    here.held = JSON.stringify({ taxEnabled: false, taxRegime: 1 });
    await useSettings.getState().hydrate();
    expect(useSettings.getState()).toMatchObject({ taxEnabled: false, taxRegime: 1 });
  });

  it('is not carried to another firm', async () => {
    localStorage.setItem('erp.settings.firm', 'f1');
    useSettings.setState({
      taxEnabled: false,
      taxRegime: 2,
      firmStateCode: '32',
      taxRates: [0, 12],
      defaultTaxRate: 12,
      enableDriver: true,
    });
    here.tax = { regime: 1, stateCode: null };
    await useSettings.getState().hydrate();

    expect(useSettings.getState()).toMatchObject({
      taxEnabled: true,
      taxRegime: 1,
      firmStateCode: '',
      taxRates: [0, 5],
      defaultTaxRate: 5,
      enableDriver: true,
    });
  });

  it('and its currency outlast putting every setting back', async () => {
    here.held = JSON.stringify({ enableDriver: true, currencyCode: 'KWD', decimals: 3 });
    here.tax = GST;
    await useSettings.getState().hydrate();
    vi.mocked(request).mockClear();

    useSettings.getState().reset();
    await vi.advanceTimersByTimeAsync(1000);

    const after = {
      enableDriver: false,
      taxRegime: 2,
      firmStateCode: '32',
      defaultTaxRate: 18,
      currencyCode: 'KWD',
      decimals: 3,
    };
    expect(useSettings.getState()).toMatchObject(after);
    expect(kept()).toMatchObject(after);
  });
});
