import { beforeEach, describe, expect, it, vi } from 'vitest';

/* Tax once switched off reached the screens alone; the books are told at the next sign-in. */

const { state } = vi.hoisted(() => ({
  state: { regime: 1 as number | undefined, puts: [] as unknown[], may: true },
}));

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request: vi.fn(async (_path: string, options?: { method?: string; body?: unknown }) => {
    if (options?.method === 'PUT') {
      state.puts.push(options.body);
      return options.body;
    }
    return { regime: state.regime, stateCode: 'QA' };
  }),
}));

const { matchBooksTax } = await import('./matchBooks');
const { useSettings } = await import('@/stores/settings');
const { useSession } = await import('@/stores/session');

beforeEach(() => {
  Object.assign(state, { regime: 1, may: true });
  state.puts.length = 0;
  useSettings.setState({ sync: 'firm', taxEnabled: false, taxRegime: 1 });
  useSession.setState({ can: () => state.may });
});

describe('books that charge a tax the firm switched off', () => {
  it('charge none from the next sign-in on', async () => {
    await matchBooksTax();
    expect(state.puts).toEqual([{ regime: 0, stateCode: 'QA' }]);
  });

  it.each([
    ['they charge none already', () => (state.regime = 0)],
    ['nobody could say what they charge', () => (state.regime = undefined)],
    ['this user may not change it', () => (state.may = false)],
    ['tax is on', () => useSettings.setState({ taxEnabled: true })],
    ['the settings are not the firm’s', () => useSettings.setState({ sync: 'local' })],
  ])('are left alone where %s', async (_when, arrange) => {
    arrange();
    await matchBooksTax();
    expect(state.puts).toEqual([]);
  });

  it('are not changed to a tax somebody has yet to confirm', async () => {
    useSettings.setState({ taxEnabled: true, taxRegime: 2, firmStateCode: '32' });
    await matchBooksTax();
    expect(state.puts).toEqual([]);
  });
});
