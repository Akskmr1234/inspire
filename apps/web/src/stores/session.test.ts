import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { useSession } from './session';
import * as api from '@/lib/api';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    restoreSession: vi.fn(async () => true),
    fetchPermissions: vi.fn(async () => ['*']),
    fetchCurrentUserProfile: vi.fn(async () => ({ displayName: 'Test user' })),
  };
});

beforeEach(() => {
  api.clearSession();
  sessionStorage.clear();
  useSession.setState({ status: 'unknown', lapsed: false, mustChangePassword: false });
  vi.mocked(api.restoreSession).mockResolvedValue(true);
});

it.each([true, false])(
  'restores the password-change requirement (%s) after a reload',
  async (required) => {
    api.setSession({
      accessToken: 'test',
      refreshToken: 'test',
      displayName: 'Test user',
      expiresAtUtc: '2099-01-01T00:00:00Z',
      mustChangePassword: required,
    });
    await useSession.getState().restore();
    expect(useSession.getState().status).toBe('signedIn');
    expect(useSession.getState().mustChangePassword).toBe(required);
  },
);

it('clears the requirement with the session', () => {
  api.setSession({
    accessToken: 'test',
    refreshToken: 'test',
    displayName: 'Test user',
    expiresAtUtc: '2099-01-01T00:00:00Z',
    mustChangePassword: true,
  });
  api.clearSession();
  expect(api.currentPasswordChangeRequired()).toBe(false);
});

it('shows the theme chosen for the person unless they picked their own light or dark', () => {
  localStorage.removeItem('erp.theme');
  const assigned = {
    mode: 'dark',
    modeFrom: { level: 'branch' },
    accent: 'teal',
    accentFrom: { level: 'role', name: 'Cashier' },
    textSize: null,
    textSizeFrom: null,
  } as const;

  useSession.getState().applyAssignedTheme({
    ...assigned,
    sidebar: 'solid',
    sidebarFrom: { level: 'firm' },
  });
  expect(useSession.getState().theme).toBe('dark');
  expect(useSession.getState().sidebar).toBe('solid');
  expect(localStorage.getItem('erp.assignedSidebar')).toBe('solid');
  expect(document.getElementById('erp-theme')?.textContent).toContain(
    '--color-brand-600',
  );
  expect(localStorage.getItem('erp.themeCss')).toContain('--color-brand-600');

  // Their own choice wins over it, and they can go back to it.
  useSession.getState().setTheme('light');
  useSession.getState().applyAssignedTheme(assigned);
  expect(useSession.getState().theme).toBe('light');

  useSession.getState().followAssignedTheme();
  expect(useSession.getState().theme).toBe('dark');
  expect(useSession.getState().ownTheme).toBe(false);
});

it('takes the theme off when the person signs out, for whoever signs in next', async () => {
  localStorage.removeItem('erp.theme');
  useSession.getState().applyAssignedTheme({
    mode: 'dark',
    modeFrom: { level: 'firm' },
    accent: 'rose',
    accentFrom: { level: 'firm' },
    textSize: 'large',
    textSizeFrom: { level: 'firm' },
    sidebar: 'tinted',
    sidebarFrom: { level: 'firm' },
  });

  await useSession.getState().signOut();

  expect(useSession.getState().sidebar).toBeNull();
  expect(localStorage.getItem('erp.assignedSidebar')).toBeNull();

  expect(document.getElementById('erp-theme')).toBeNull();
  expect(localStorage.getItem('erp.themeCss')).toBeNull();
  expect(localStorage.getItem('erp.assignedTheme')).toBeNull();
  expect(useSession.getState().theme).toBe('light');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
});

/** A token naming the firms and branches it lets its holder work in. */
function tokenFor(firms: readonly string[], branches: readonly string[]): string {
  const payload = btoa(
    JSON.stringify({
      sub: 'user',
      unique_name: 'user-name',
      firm_id: firms,
      branch_id: branches,
    }),
  )
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `header.${payload}.signature`;
}

it('opens the firm whose code the person signed in with, in a branch they may work in', async () => {
  localStorage.removeItem('erp.firm');
  localStorage.removeItem('erp.branch');
  vi.spyOn(api, 'login').mockImplementation(async () => {
    const auth = {
      accessToken: tokenFor(['firm-main', 'firm-strt'], ['branch-main', 'branch-strt']),
      refreshToken: 'test',
      displayName: 'Test user',
      expiresAtUtc: '2099-01-01T00:00:00Z',
      mustChangePassword: false,
    };
    api.setSession(auth, 'STRT');
    return auth;
  });
  vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
    if (path === '/platform/firms/mine') {
      return [
        {
          firmId: 'firm-main',
          code: 'MAIN',
          name: 'Inspire Trading',
          branches: [{ branchId: 'branch-main' }],
        },
        {
          firmId: 'firm-strt',
          code: 'STRT',
          name: 'Startech',
          branches: [{ branchId: 'branch-other' }, { branchId: 'branch-strt' }],
        },
      ];
    }
    return [];
  });

  await useSession.getState().signIn('admin', 'secret', 'STRT', 'strt');

  expect(useSession.getState().status).toBe('signedIn');
  expect(api.currentFirmId()).toBe('firm-strt');
  expect(api.currentBranchId()).toBe('branch-strt');
});

describe('while the server is out of reach', () => {
  const away = new api.ApiError(0, 'Http.Unreachable', 'Could not reach the server.');

  afterEach(() => {
    vi.mocked(api.restoreSession).mockReset().mockResolvedValue(true);
    vi.mocked(api.fetchPermissions).mockReset().mockResolvedValue(['*']);
  });

  it('nobody is signed out, and the session is there once it is back', async () => {
    vi.mocked(api.restoreSession).mockRejectedValueOnce(away);
    await useSession.getState().restore();
    expect(useSession.getState().status).toBe('unreachable');

    await useSession.getState().restore();
    expect(useSession.getState().status).toBe('signedIn');
  });

  it('nobody is let in with no rights for want of knowing them', async () => {
    vi.mocked(api.fetchPermissions).mockRejectedValueOnce(away);
    await useSession.getState().restore();
    expect(useSession.getState().status).toBe('unreachable');
  });

  it('a refusal to say what they may do is still an answer', async () => {
    vi.mocked(api.fetchPermissions).mockRejectedValueOnce(
      new api.ApiError(403, 'Auth.PasswordChangeRequired', 'Change it first.'),
    );
    await useSession.getState().restore();

    expect(useSession.getState().status).toBe('signedIn');
    expect(useSession.getState().can('sales:invoice:create')).toBe(false);
  });
});

describe('a session that ends under a screen that is open', () => {
  /** What the server answers a sign-in with. */
  const signsIn = (firms: readonly string[]): api.AuthenticationResponse => ({
    accessToken: tokenFor(firms, ['branch-1', 'branch-2']),
    refreshToken: 'test',
    displayName: 'Test user',
    expiresAtUtc: '2099-01-01T00:00:00Z',
    mustChangePassword: false,
  });

  /** Has the server refuse the session, as it would whatever is asked for next. */
  async function refused(): Promise<void> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 401 })),
    );
    await api.request('/inventory/brands').catch(() => undefined);
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(api.fetchPermissions).mockResolvedValue(['*']);
    api.setSession(signsIn(['firm-1', 'firm-2']), 'CO');
    useSession.setState({ status: 'signedIn', tenantCode: 'CO' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the person to sign in again, and keeps them where they were', async () => {
    api.chooseFirm('firm-2', 'branch-2');
    await refused();
    expect(useSession.getState()).toMatchObject({ status: 'signedIn', lapsed: true });

    // Their default is firm 1; what is on the screen is firm 2's all the same.
    localStorage.setItem(
      'erp.default.user',
      JSON.stringify({ firmId: 'firm-1', branchId: 'branch-1' }),
    );
    const login = vi.spyOn(api, 'login').mockImplementation(async () => {
      const auth = signsIn(['firm-1', 'firm-2']);
      api.setSession(auth, 'CO');
      return auth;
    });
    await useSession.getState().signInAgain('secret');

    expect(login).toHaveBeenCalledWith('user-name', 'secret', 'CO');
    expect(useSession.getState()).toMatchObject({ status: 'signedIn', lapsed: false });
    expect([api.currentFirmId(), api.currentBranchId()]).toEqual(['firm-2', 'branch-2']);
  });

  it('asks again at the next refusal where the question was put away', async () => {
    await refused();
    useSession.getState().dismissLapse();
    expect(useSession.getState().lapsed).toBe(false);

    await refused();
    expect(useSession.getState().lapsed).toBe(true);
  });

  it('asks nobody who is not signed in', async () => {
    useSession.setState({ status: 'signedOut' });
    await refused();
    expect(useSession.getState().lapsed).toBe(false);
  });

  it('is over for good once they sign out instead', async () => {
    await refused();
    await useSession.getState().signOut();
    expect(useSession.getState()).toMatchObject({ status: 'signedOut', lapsed: false });
  });
});
