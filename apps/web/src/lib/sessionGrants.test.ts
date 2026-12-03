import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSession, renewForGrants, sessionFirmIds, setSession } from '@/lib/api';

/*
  The server takes the firm and branch from the session's token, which lists them as
  they were at sign-in. A firm granted since is held - the firm list shows it - but
  not carried, and until the session is renewed it cannot be switched to.
*/

/** A token whose payload carries the given claims; the signature is never read here. */
function token(claims: Record<string, unknown>): string {
  const payload = btoa(JSON.stringify(claims))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `header.${payload}.signature`;
}

const session = (firms: string[]) => ({
  accessToken: token({ sub: 'u1', firm_id: firms }),
  expiresAtUtc: '2099-01-01T00:00:00Z',
  refreshToken: `refresh-${firms.join('-')}`,
  mustChangePassword: false,
  displayName: 'U1',
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearSession();
});

describe('renewForGrants', () => {
  it('renews the session once for a firm granted since sign-in, which it then carries', async () => {
    setSession(session(['f1']));
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(session(['f1', 'f2'])), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetch);

    expect(await renewForGrants(['f1', 'f2'], sessionFirmIds())).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain('/auth/refresh');
    expect(sessionFirmIds()).toEqual(['f1', 'f2']);

    // Carried now: nothing more to renew for.
    expect(await renewForGrants(['f1', 'f2'], sessionFirmIds())).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not renew for what the session already carries, nor twice for the same grant', async () => {
    setSession(session(['f1']));
    // A renewal that still leaves f3 out - an inactive firm, say - is not repeated.
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(session(['f1'])), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetch);

    expect(await renewForGrants(['f1'], sessionFirmIds())).toBe(false);
    expect(fetch).not.toHaveBeenCalled();

    expect(await renewForGrants(['f1', 'f3'], sessionFirmIds())).toBe(true);
    expect(await renewForGrants(['f1', 'f3'], sessionFirmIds())).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
