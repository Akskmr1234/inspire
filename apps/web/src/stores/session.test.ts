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
