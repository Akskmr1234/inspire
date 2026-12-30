import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import {
  ApiError,
  applyDefaultSelection,
  chooseBranch,
  chooseFirm,
  clearSession,
  currentBranchId,
  currentFirmId,
  getStoredRefreshToken,
  logout,
  onSessionEnded,
  renewSession,
  request,
  requestBlob,
  restoreSession,
  seesWholeFirm,
  setSession,
  unanswered,
} from '@/lib/api';

/*
  What a request says when it fails for no reason of the server's: the connection is
  gone, a proxy answers for a server that is restarting, or the session is over. Each
  once reached the screen as an empty red box, "Bad Gateway", or nothing at all.
*/

/** A token whose payload carries the given claims; the signature is never read here. */
function token(claims: Record<string, unknown>): string {
  const payload = btoa(JSON.stringify(claims))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `header.${payload}.signature`;
}

const sessionOf = (
  userId: string,
  refreshToken: string,
  firms: readonly string[] = ['f1', 'f2'],
  branches: readonly string[] = ['b1', 'b2'],
) => ({
  accessToken: token({
    sub: userId,
    unique_name: `${userId}-name`,
    firm_id: firms,
    branch_id: branches,
  }),
  expiresAtUtc: '2099-01-01T00:00:00Z',
  refreshToken,
  mustChangePassword: false,
  displayName: userId,
});

const answer = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

const fetch = vi.fn<typeof globalThis.fetch>();

/** What a request was sent with, by its place among them, counted from the last. */
const headersSent = (): Headers =>
  new Headers(fetch.mock.calls.at(-1)?.[1]?.headers as Record<string, string>);

/** What a request fails with. */
async function failure(of: Promise<unknown>): Promise<ApiError> {
  const cause = await of.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(cause instanceof ApiError)) throw new Error(`Not an ApiError: ${String(cause)}`);
  return cause;
}

const save = { method: 'POST', body: { name: 'Pen' } } as const;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', fetch);
  setSession(sessionOf('u1', 'r1'), 'CO');
});

afterEach(() => {
  fetch.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  onSessionEnded(() => undefined);
  clearSession();
});

describe('a request nothing came back from', () => {
  beforeEach(() => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
  });

  it('asks for the connection to be checked where a list was read', async () => {
    const cause = await failure(request('/inventory/brands'));

    expect(cause.detail).toBe(
      'Could not reach the server. Check your connection and try again.',
    );
    expect(unanswered(cause)).toBe(true);
  });

  it('says to look before saving again, since the save may have got there', async () => {
    expect((await failure(request('/inventory/brands', save))).detail).toBe(
      'The connection was lost before the server answered. Check whether this was saved before you try again.',
    );
  });

  it('says nothing was saved where the browser knows it never left', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    expect((await failure(request('/inventory/brands', save))).detail).toBe(
      'You are offline, so nothing was saved. Check your connection and try again.',
    );
  });

  it('is left as it is where whoever asked gave up on it', async () => {
    const asked = new AbortController();
    asked.abort();
    const abort = new DOMException('Aborted', 'AbortError');
    fetch.mockRejectedValue(abort);

    await expect(request('/inventory/brands', { signal: asked.signal })).rejects.toBe(
      abort,
    );
  });
});

describe('an answer that says nothing for itself', () => {
  it.each([
    [502, undefined, 'The server is not answering just now. Try again in a minute.'],
    [503, undefined, 'The server is not answering just now. Try again in a minute.'],
    [
      500,
      { title: 'An error occurred while processing your request.' },
      'Something went wrong on the server. Try again, and tell your administrator if it keeps happening.',
    ],
    [404, { title: 'Not Found' }, 'This could not be found. It may have been removed.'],
  ])('is put into words by its status (%i)', async (status, body, words) => {
    fetch.mockResolvedValue(answer(status, body));

    expect((await failure(request('/inventory/brands'))).detail).toBe(words);
  });

  it('leaves a save in doubt where a proxy gave up waiting for the server', async () => {
    fetch.mockResolvedValue(answer(502));

    expect((await failure(request('/inventory/brands', save))).detail).toMatch(
      /Check whether this was saved/,
    );
  });

  it('never talks over the reason the server gives', async () => {
    fetch.mockResolvedValue(
      answer(409, { title: 'Brand.DuplicateCode', detail: 'This code is taken.' }),
    );

    const cause = await failure(request('/inventory/brands', save));
    expect(cause).toMatchObject({
      code: 'Brand.DuplicateCode',
      detail: 'This code is taken.',
    });
    expect(unanswered(cause)).toBe(false);
  });

  it('counts one cut off half way, or that is no answer of ours, as none', async () => {
    fetch.mockResolvedValue(new Response('[{"name":"Pe', { status: 200 }));
    expect(unanswered(await failure(request('/inventory/brands')))).toBe(true);

    const cut = answer(200, {});
    vi.spyOn(cut, 'blob').mockRejectedValue(new TypeError('network error'));
    fetch.mockResolvedValue(cut);
    expect(unanswered(await failure(requestBlob('/platform/import/exporter')))).toBe(
      true,
    );
  });
});

describe('a session that has run out', () => {
  const ended = vi.fn();

  beforeEach(() => {
    ended.mockReset();
    onSessionEnded(ended);
  });

  it('is said once it cannot be renewed, and asked for again', async () => {
    fetch.mockResolvedValue(answer(401, { title: 'Unauthorized' }));

    expect((await failure(request('/inventory/brands', save))).detail).toBe(
      'Your session has ended. Sign in again to carry on.',
    );
    expect(ended).toHaveBeenCalledTimes(1);
    expect(getStoredRefreshToken()).toBeNull();
  });

  it.each([
    ['is restarting', () => Promise.resolve(answer(503))],
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is kept while the server %s, and renewed by the next request', async (_, away) => {
    fetch
      .mockResolvedValueOnce(answer(401))
      .mockImplementationOnce(away)
      .mockResolvedValueOnce(answer(401))
      .mockResolvedValueOnce(answer(200, sessionOf('u1', 'r2')))
      .mockResolvedValueOnce(answer(200, ['Pen']));

    expect(unanswered(await failure(request('/inventory/brands')))).toBe(true);
    expect(getStoredRefreshToken()).toBe('r1');
    expect(ended).not.toHaveBeenCalled();

    expect(await request('/inventory/brands')).toEqual(['Pen']);
    expect(getStoredRefreshToken()).toBe('r2');
  });

  it('is not carried on in the name of somebody who has signed in since', async () => {
    fetch
      .mockResolvedValueOnce(answer(401))
      .mockResolvedValueOnce(answer(200, sessionOf('u2', 'theirs')));

    expect((await failure(request('/inventory/brands', save))).status).toBe(401);
    expect(ended).toHaveBeenCalledTimes(1);

    // Theirs to go on with in their own tab, which signing out of this one leaves alone.
    await logout();
    expect(getStoredRefreshToken()).toBe('theirs');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('is renewed by one tab at a time, with the token the last of them left', async () => {
    const turns: Array<() => Promise<unknown>> = [];
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: {
        request: (_: string, __: unknown, work: () => Promise<unknown>) =>
          new Promise((done) => {
            turns.push(async () => done(await work()));
          }),
      },
    });

    const renewed = renewSession();
    expect(fetch).not.toHaveBeenCalled();
    // The tab before it renewed meanwhile, and left the new token on the device.
    localStorage.setItem('erp.refreshToken', 'r2');
    fetch.mockResolvedValueOnce(answer(200, sessionOf('u1', 'r3')));
    await turns[0]?.();

    expect(await renewed).toBe(true);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
      refreshToken: 'r2',
    });
  });

  it('is renewed all the same where the tab whose turn it is never finishes', async () => {
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: {
        request: () => Promise.reject(new DOMException('Timed out', 'TimeoutError')),
      },
    });
    fetch.mockResolvedValueOnce(answer(200, sessionOf('u1', 'r2')));

    expect(await renewSession()).toBe(true);
  });
});

describe('seeing every branch of a firm', () => {
  it('goes by the firm in hand, as the token says', () => {
    setSession({
      ...sessionOf('u1', 'r1'),
      accessToken: token({
        sub: 'u1',
        firm_id: ['f1', 'f2'],
        branch_id: ['b1', 'b2'],
        whole_firm_id: 'f2',
      }),
    });

    chooseFirm('f1', 'b1');
    expect(seesWholeFirm()).toBe(false);

    chooseFirm('f2', 'b2');
    expect(seesWholeFirm()).toBe(true);

    clearSession();
    expect(seesWholeFirm()).toBe(false);
  });
});

describe('two tabs in two firms', () => {
  /** What another tab does: it keeps its choice for itself, and for tabs to come. */
  function anotherTabOpens(firm: string, branch: string): void {
    localStorage.setItem('erp.firm', firm);
    localStorage.setItem('erp.branch', branch);
  }

  it('each save into the one they show', async () => {
    chooseFirm('f1', 'b1');
    anotherTabOpens('f2', 'b2');
    fetch.mockResolvedValue(answer(204));

    await request('/inventory/brands', save);
    expect(headersSent().get('X-Erp-Firm')).toBe('f1');
    expect(headersSent().get('X-Erp-Branch')).toBe('b1');
    expect([currentFirmId(), currentBranchId()]).toEqual(['f1', 'b1']);

    // Still so once this one is reloaded.
    fetch.mockResolvedValue(answer(200, sessionOf('u1', 'r2')));
    await restoreSession();
    expect(currentFirmId()).toBe('f1');
  });

  it('keep to it even where nobody ever chose one', async () => {
    fetch.mockResolvedValue(answer(200, sessionOf('u1', 'r2')));
    await restoreSession();
    expect(currentFirmId()).toBe('f1');

    anotherTabOpens('f2', 'b2');
    expect([currentFirmId(), currentBranchId()]).toEqual(['f1', 'b1']);
  });

  it('a new one starts in the firm last chosen on the device', async () => {
    anotherTabOpens('f2', 'b2');
    fetch.mockResolvedValue(answer(200, sessionOf('u1', 'r2')));
    await restoreSession();

    expect([currentFirmId(), currentBranchId()]).toEqual(['f2', 'b2']);
  });

  it('whoever signs in next starts where the device was left, not this tab', () => {
    chooseFirm('f1', 'b1');
    anotherTabOpens('f2', 'b2');
    applyDefaultSelection();

    expect([currentFirmId(), currentBranchId()]).toEqual(['f2', 'b2']);
  });

  it('nothing is saved into another firm once the one on the screen is withdrawn', async () => {
    chooseFirm('f2', 'b2');
    setSession(sessionOf('u1', 'r2', ['f1'], ['b1']));

    expect((await failure(request('/inventory/brands', save))).detail).toMatch(
      /You can no longer work in this firm or branch/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('nor into another branch', async () => {
    chooseBranch('b2');
    setSession(sessionOf('u1', 'r2', ['f1', 'f2'], ['b1']));

    expect((await failure(request('/inventory/brands', save))).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
});
