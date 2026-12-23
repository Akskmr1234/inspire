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
    user: 'u1',
    held: null as string | null,
    /** What the server answers a save with, where it does not take it. */
    refuses: null as Error | null,
    /** Whether the server is out of reach, for reading and saving alike. */
    away: false,
    tax: null as { regime: number; stateCode: string | null } | null,
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    currentFirmId: () => here.firm,
    currentUserId: () => here.user,
    request: vi.fn(
      async (
        path: string,
        options?: { readonly method?: string; readonly body?: unknown },
      ) => {
        if (here.away) throw new actual.ApiError(0, 'Http.Unreachable', '');
        if (path === '/platform/firms/mine') return FIRMS;
        if (path === '/settings/tax') return here.tax ?? {};
        if (options?.method === 'PUT') {
          if (here.refuses) throw here.refuses;
          here.held = (options.body as { value: string }).value;
          return undefined;
        }
        return { value: here.held };
      },
    ),
  };
});

const { settleSettings, useSettings } = await import('@/stores/settings');
const { ApiError, request } = await import('@/lib/api');

/** What was sent to be kept as the firm's settings. */
function kept(): Record<string, unknown> | null {
  const put = vi
    .mocked(request)
    .mock.calls.findLast(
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
  here.user = 'u1';
  here.held = null;
  here.refuses = null;
  here.away = false;
  here.tax = null;
  // Local first: putting back a firm's settings would save them as that firm's.
  useSettings.setState({ sync: 'local' });
  useSettings.getState().reset();
});

afterEach(async () => {
  // Nothing one test left to be saved goes out with the next one's.
  here.refuses = null;
  await vi.advanceTimersByTimeAsync(60_000);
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

describe('settings the server did not answer for', () => {
  it('are to be asked for again, with what was changed until then', async () => {
    here.held = JSON.stringify({ salesRoundTo: 1, enableDriver: true });
    here.away = true;
    expect(await useSettings.getState().hydrate()).toBe(false);

    useSettings.getState().update({ salesRoundTo: 0.5 });
    here.away = false;
    expect(await useSettings.getState().hydrate()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);

    const both = { salesRoundTo: 0.5, enableDriver: true };
    expect(useSettings.getState()).toMatchObject({ ...both, sync: 'firm' });
    expect(JSON.parse(here.held ?? '{}')).toMatchObject(both);
  });

  it('are left at that where it says there are none to read', async () => {
    vi.mocked(request).mockRejectedValueOnce(new ApiError(404, 'Firm.None', ''));
    vi.mocked(request).mockRejectedValueOnce(new ApiError(404, 'Firm.None', ''));

    expect(await useSettings.getState().hydrate()).toBe(true);
    expect(useSettings.getState().sync).toBe('local');
  });
});

describe('a change to the firm’s settings', () => {
  /** What the firm has, opened here. */
  async function opened(held: Record<string, unknown>): Promise<void> {
    here.held = JSON.stringify(held);
    await useSettings.getState().hydrate();
    vi.mocked(request).mockClear();
  }

  it('is saved over what another counter changed since, and takes that up', async () => {
    await opened({ salesRoundTo: 0, enableDriver: false });
    // Switched on at the next counter, after this one read the settings.
    here.held = JSON.stringify({ salesRoundTo: 0, enableDriver: true });

    useSettings.getState().update({ salesRoundTo: 0.25 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(kept()).toMatchObject({ salesRoundTo: 0.25, enableDriver: true });
    expect(useSettings.getState()).toMatchObject({
      salesRoundTo: 0.25,
      enableDriver: true,
    });
  });

  it('survives the page being closed on it', async () => {
    await opened({ salesRoundTo: 0 });
    useSettings.getState().update({ salesRoundTo: 0.5 });
    expect(kept()).toBeNull();

    // The next visit, which reads the firm's copy over this browser's.
    await useSettings.getState().hydrate();
    expect(useSettings.getState().salesRoundTo).toBe(0.5);
    await vi.advanceTimersByTimeAsync(1000);
    expect(kept()).toMatchObject({ salesRoundTo: 0.5 });

    // Saved now, it is not brought back over what is decided later.
    here.held = JSON.stringify({ salesRoundTo: 1 });
    await useSettings.getState().hydrate();
    expect(useSettings.getState().salesRoundTo).toBe(1);
  });

  it('is never sent to another firm, nor for another person', async () => {
    await opened({ salesRoundTo: 0 });
    useSettings.getState().update({ salesRoundTo: 0.5 });
    here.firm = 'f1';
    await vi.advanceTimersByTimeAsync(1000);
    expect(kept()).toBeNull();

    await opened({ salesRoundTo: 5 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(useSettings.getState().salesRoundTo).toBe(5);

    here.firm = 'f2';
    here.user = 'u2';
    await opened({ salesRoundTo: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(useSettings.getState().salesRoundTo).toBe(0);
    expect(kept()).toBeNull();
  });

  it('goes out at once where the session is about to leave the firm', async () => {
    await opened({ salesRoundTo: 0 });
    useSettings.getState().update({ salesRoundTo: 0.5 });
    await settleSettings();

    expect(kept()).toMatchObject({ salesRoundTo: 0.5 });
  });

  it('is kept and tried again where the server is out of reach', async () => {
    await opened({ salesRoundTo: 0 });
    here.refuses = new TypeError('Failed to fetch');
    useSettings.getState().update({ salesRoundTo: 0.5 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(useSettings.getState()).toMatchObject({ sync: 'unsent', salesRoundTo: 0.5 });

    // Changed again meanwhile: both go out together.
    useSettings.getState().update({ enableDriver: true });
    here.refuses = null;
    await vi.advanceTimersByTimeAsync(30_000);

    expect(useSettings.getState().sync).toBe('firm');
    expect(JSON.parse(here.held ?? '{}')).toMatchObject({
      salesRoundTo: 0.5,
      enableDriver: true,
    });
  });

  it('is not tried again where the person may not change them', async () => {
    await opened({ salesRoundTo: 0 });
    here.refuses = new ApiError(403, 'forbidden', '');
    useSettings.getState().update({ salesRoundTo: 0.5 });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(useSettings.getState().sync).toBe('read-only');
    expect(
      vi
        .mocked(request)
        .mock.calls.filter(
          ([, options]) => (options as { method?: string } | undefined)?.method === 'PUT',
        ),
    ).toHaveLength(1);
  });

  it('made while an earlier one is on its way is sent after it', async () => {
    await opened({ salesRoundTo: 0 });
    useSettings.getState().update({ salesRoundTo: 0.5, pageSize: 100 });
    await vi.advanceTimersByTimeAsync(600);
    useSettings.getState().update({ salesRoundTo: 1, pageSize: 50 });
    await vi.advanceTimersByTimeAsync(2000);

    expect(useSettings.getState()).toMatchObject({ salesRoundTo: 1, pageSize: 50 });
    expect(JSON.parse(here.held ?? '{}')).toMatchObject({ salesRoundTo: 1 });
    // How many rows a list shows stays with this browser.
    expect(JSON.parse(here.held ?? '{}')).not.toHaveProperty('pageSize');
  });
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
