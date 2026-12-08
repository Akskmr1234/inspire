import { beforeEach, expect, it, vi } from 'vitest';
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
  useSession.setState({ status: 'unknown', mustChangePassword: false });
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
