/**
 * The typed HTTP client for the ERP API.
 *
 * Token handling, deliberately split:
 *
 *   The access token is held in memory only. It is never written to
 *   localStorage, so a cross-site scripting flaw cannot read it out of storage
 *   and it disappears when the tab closes.
 *
 *   The refresh token is held in localStorage, because a signed-in user
 *   reasonably expects to stay signed in across a reload. That is a real
 *   trade-off, not an oversight: an httpOnly, SameSite cookie would be stronger,
 *   but the API does not set cookies, so moving to one is a server change. The
 *   mitigation that does exist is refresh-token rotation with family
 *   revocation - presenting a token twice revokes the whole session family,
 *   because reuse cannot be distinguished from theft.
 */

import i18next from 'i18next';
import {
  branchOf,
  branchesOf,
  claim,
  displayNameOf,
  firmsOf,
  wholeFirmsOf,
} from '@/lib/branch';

const REFRESH_TOKEN_KEY = 'erp.refreshToken';
const TENANT_CODE_KEY = 'erp.tenantCode';
const DISPLAY_NAME_KEY = 'erp.displayName';

/** Reads the cached display name from previous sign-in. */
export function getStoredDisplayName(): string | null {
  return localStorage.getItem(DISPLAY_NAME_KEY);
}

/**
 * Where the API lives, baked in when the bundle is built.
 *
 * Vite inlines `VITE_*` variables at build time, so this is fixed the moment the
 * image is produced and cannot be changed by setting an environment variable on the
 * running container. Deploying the UI and the API as separate services therefore
 * means supplying the API's public HTTPS origin as a build argument.
 *
 * Left unset it falls back to a same-origin relative path, which is what local
 * development wants - Vite proxies `/api` to the API and the browser issues no
 * preflight - and what a single-origin deployment behind one reverse proxy wants too.
 * Deliberately no localhost default: a default that happens to work on a developer's
 * machine ships a bundle pointing at the user's own computer, which fails only in the
 * browser and leaves nothing in any log.
 */
const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

let accessToken: string | null = null;
let passwordChangeRequired = false;
let profileCompletionRequired = false;

/**
 * Who this tab is signed in as, kept when the session ends so that they, and nobody
 * else, can take it up again. The sign-in kept for the next visit is shared by every
 * tab, and may by then be another person's.
 */
let person: { readonly id: string; readonly userName: string | null } | null = null;

/** What is told when a session that was open has ended; see {@link onSessionEnded}. */
let sessionEnded: (() => void) | null = null;

/** Calls back when the server no longer accepts the session of the screen that is open. */
export function onSessionEnded(listener: () => void): void {
  sessionEnded = listener;
}

/** The name this tab was signed in with, which signing in again after a lapse needs. */
export function currentUserName(): string | null {
  return person?.userName ?? null;
}

/** The requirement returned by sign-in or refresh, including after a reload. */
export function currentPasswordChangeRequired(): boolean {
  return passwordChangeRequired;
}

/** Whether the user has still to give their email address and name: their first sign-in. */
export function currentProfileCompletionRequired(): boolean {
  return profileCompletionRequired;
}

/** An error carrying the API's RFC 9457 problem details. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** The stable error code, e.g. `Voucher.NotBalanced`. Branch on this, not the message. */
    readonly code: string,
    readonly detail: string,
  ) {
    super(detail || code);
    this.name = 'ApiError';
  }
}

interface ProblemDetails {
  readonly title?: string;
  readonly detail?: string;
  readonly status?: number;
}

export interface AuthenticationResponse {
  readonly accessToken: string;
  readonly expiresAtUtc: string;
  readonly refreshToken: string;
  readonly mustChangePassword: boolean;
  readonly displayName: string;
  /** Set when the password was right but a second factor is still needed. */
  readonly mfa?: MfaChallenge | null;
  /** The user's first sign-in: their email address and name are still to be given. */
  readonly mustCompleteProfile?: boolean;
}

/** The kinds of second factor, as the server numbers them. */
export const MfaFactorKind = { authenticator: 1, push: 2, backupCodes: 3 } as const;

/** A second factor sign-in can finish with. */
export interface MfaFactorChoice {
  readonly factorId: string;
  readonly kind: number;
  readonly label: string;
}

/** What finishing a sign-in with a second factor needs. */
export interface MfaChallenge {
  readonly ticket: string;
  readonly expiresAtUtc: string;
  readonly factors: readonly MfaFactorChoice[];
}

/** Reads the persisted refresh token, if a previous session left one. */
export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

/** Reads the last company code used, so the sign-in form can prefill it. */
export function getStoredTenantCode(): string | null {
  return localStorage.getItem(TENANT_CODE_KEY);
}

/** Records the tokens from a successful sign-in or renewal. */
export function setSession(auth: AuthenticationResponse, tenantCode?: string): void {
  accessToken = auth.accessToken;
  const id = claim(auth.accessToken, 'sub');
  person = id ? { id, userName: claim(auth.accessToken, 'unique_name') } : null;
  passwordChangeRequired = auth.mustChangePassword;
  profileCompletionRequired = auth.mustCompleteProfile === true;
  localStorage.setItem(REFRESH_TOKEN_KEY, auth.refreshToken);

  const name = auth.displayName || displayNameOf(auth.accessToken);
  if (name) {
    localStorage.setItem(DISPLAY_NAME_KEY, name);
  }

  if (tenantCode) {
    localStorage.setItem(TENANT_CODE_KEY, tenantCode);
  }
}

/**
 * The branch the server would scope this session's requests to.
 *
 * Read from the access token rather than asked for, because the token is where the
 * server reads it from too — see `branchOf`. Null before sign-in, and null for a
 * user who holds no branch.
 */
export function currentBranchId(): string | null {
  const chosen = chosenBranch();
  return chosen !== null && branchesOf(accessToken).includes(chosen)
    ? chosen
    : branchOf(accessToken);
}

/** Where the branch somebody switched to is kept, across reloads, on this device. */
const BRANCH_KEY = 'erp.branch';

/**
 * The firm or branch this tab works in, kept for the tab alone. The one last chosen on
 * the device is where a new tab starts; without its own, a tab showing one firm would
 * save into another as soon as a second tab was switched to it.
 */
function tabsOwn(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function chosen(key: string): string | null {
  try {
    return tabsOwn(key) ?? localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps a choice for this tab, and as where the next one opened on the device starts. */
function choose(key: string, id: string | null): void {
  try {
    if (id) {
      sessionStorage.setItem(key, id);
      localStorage.setItem(key, id);
    } else {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    }
  } catch {
    // Storage refused (a private window): the switch lasts until the page reloads.
  }
}

const chosenBranch = (): string | null => chosen(BRANCH_KEY);

/**
 * Settles which firm and branch this tab works in: the ones it, or else the device, had
 * last, where the session still grants them, else the session's first. From then on only
 * the person moves it.
 */
function settleWorkplace(): void {
  const firm = currentFirmId();
  const branch = currentBranchId();
  try {
    if (firm) sessionStorage.setItem(FIRM_KEY, firm);
    else sessionStorage.removeItem(FIRM_KEY);
    if (branch) sessionStorage.setItem(BRANCH_KEY, branch);
    else sessionStorage.removeItem(BRANCH_KEY);
  } catch {
    // Storage refused: the tab goes by the session's first firm, as the server does.
  }
}

/** Every branch the session may work in, as the token lists them. */
export function sessionBranchIds(): readonly string[] {
  return branchesOf(accessToken);
}

/**
 * Whether the person sees every branch of the firm they are in. The others see their own
 * branches' documents and figures, and leave alone what is the whole firm's. The server
 * decides both: this only keeps the screens from offering what it would refuse.
 */
export function seesWholeFirm(): boolean {
  const firm = currentFirmId();

  return firm !== null && wholeFirmsOf(accessToken).includes(firm);
}

/**
 * Switches the branch the session works in. Sent to the server on every request,
 * which honours it only for a branch the token already grants.
 */
export function chooseBranch(branchId: string): void {
  choose(BRANCH_KEY, branchId);
}

/** The signed-in user, by the identifier the server knows them by; null before sign-in. */
export function currentUserId(): string | null {
  return claim(accessToken, 'sub');
}

/** The firm the session works in: the one switched to, else the token's first, as the server takes it. */
export function currentFirmId(): string | null {
  const chosen = chosenFirm();
  return chosen !== null && firmsOf(accessToken).includes(chosen)
    ? chosen
    : claim(accessToken, 'firm_id');
}

/** Where the firm somebody switched to is kept, across reloads, on this device. */
const FIRM_KEY = 'erp.firm';

const chosenFirm = (): string | null => chosen(FIRM_KEY);

/** Every firm the session may work in, as the token lists them. */
export function sessionFirmIds(): readonly string[] {
  return firmsOf(accessToken);
}

/**
 * Switches the firm the session works in, and with it the branch - one of that firm's,
 * since a branch of the firm left behind would not be the server's to honour.
 */
export function chooseFirm(firmId: string, branchId: string | null): void {
  choose(FIRM_KEY, firmId);
  choose(BRANCH_KEY, branchId);
}

/** A user's default firm and branch, chosen in Settings. */
export interface DefaultSelection {
  readonly firmId: string;
  readonly branchId: string | null;
}

const defaultKey = (userId: string): string => `erp.default.${userId}`;

/** The firm and branch a user starts in at sign-in on this device, if they chose one. */
export function defaultSelection(
  userId: string | null = currentUserId(),
): DefaultSelection | null {
  if (!userId) return null;
  try {
    const stored = localStorage.getItem(defaultKey(userId));
    if (!stored) return null;
    const parsed = JSON.parse(stored) as Partial<DefaultSelection>;
    return typeof parsed.firmId === 'string'
      ? { firmId: parsed.firmId, branchId: parsed.branchId ?? null }
      : null;
  } catch {
    return null;
  }
}

/** Saves, or with null clears, the current user's default firm and branch. */
export function saveDefaultSelection(selection: DefaultSelection | null): void {
  const userId = currentUserId();
  if (!userId) return;
  try {
    if (selection) localStorage.setItem(defaultKey(userId), JSON.stringify(selection));
    else localStorage.removeItem(defaultKey(userId));
  } catch {
    // Storage refused (a private window): nothing to remember it in.
  }
}

/**
 * Moves the session to the user's default firm and branch, where they chose one and
 * this sign-in still grants it. Called at sign-in, so whoever used the device before
 * does not decide where the next person starts.
 */
export function applyDefaultSelection(): void {
  // Where the tab was before is the last person's.
  try {
    sessionStorage.removeItem(FIRM_KEY);
    sessionStorage.removeItem(BRANCH_KEY);
  } catch {
    // Storage refused: nothing was kept.
  }

  const start = defaultSelection();
  if (start && firmsOf(accessToken).includes(start.firmId)) {
    const branch =
      start.branchId !== null && branchesOf(accessToken).includes(start.branchId)
        ? start.branchId
        : null;
    chooseFirm(start.firmId, branch);
  }

  settleWorkplace();
}

/**
 * Reads the current user's display name, either from the active token or from local storage.
 */
export function currentDisplayName(): string | null {
  return displayNameOf(accessToken) ?? getStoredDisplayName();
}

/** Clears the session. The company code is kept: it is a convenience, not a secret. */
export function clearSession(): void {
  accessToken = null;
  passwordChangeRequired = false;
  profileCompletionRequired = false;
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(DISPLAY_NAME_KEY);
}

/**
 * Whether a request went unanswered, rather than being refused on its merits. No list to
 * read, nothing found and not being allowed are answers; no connection is not one.
 */
export function unanswered(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 0 || cause.status >= 500);
}

/** Why something failed, as a person is told. */
export function failureText(cause: unknown): string {
  if (cause instanceof ApiError) return cause.detail || cause.code;
  return cause instanceof Error ? cause.message : String(cause);
}

/** What a failed answer means, by its status, where it says nothing for itself. */
const FAILURE_WORDS: Readonly<Record<number, string>> = {
  400: 'failure.notUnderstood',
  401: 'failure.sessionEnded',
  404: 'failure.notFound',
  413: 'failure.tooLarge',
  429: 'failure.tooMany',
  502: 'failure.serverAway',
  503: 'failure.serverAway',
  504: 'failure.serverAway',
};

/** Whether a request changes something, so that not knowing how it ended matters. */
const isSaving = (options: RequestOptions): boolean =>
  (options.method ?? 'GET') !== 'GET' && !options.skipRefresh;

/**
 * What a request nothing came back from says. A list can simply be asked for again; what
 * was being saved may have got there all the same and only the answer been lost, so
 * unless the browser knows it never left, the person is told to look before saving twice.
 */
function unreachable(options: RequestOptions): ApiError {
  const lost = navigator.onLine ? 'failure.noAnswer' : 'failure.offline';
  return new ApiError(
    0,
    'Http.Unreachable',
    i18next.t(isSaving(options) ? lost : 'failure.unreachable'),
  );
}

/** Waits for an answer, or for all of one, which the connection may not last for. */
async function received<TAnswer>(
  options: RequestOptions,
  answer: () => Promise<TAnswer>,
): Promise<TAnswer> {
  try {
    return await answer();
  } catch (cause) {
    // Given up on by whoever asked, which is no failure of the connection.
    if (options.signal?.aborted) throw cause;
    throw unreachable(options);
  }
}

async function toApiError(
  response: Response,
  options: RequestOptions = {},
): Promise<ApiError> {
  let problem: ProblemDetails = {};

  try {
    problem = (await response.json()) as ProblemDetails;
  } catch {
    // A non-JSON body (a proxy error page, an empty 502). Fall through to the
    // status text rather than masking the real status with a parse failure.
  }

  const { status } = response;
  // A proxy that gave up waiting does not know what became of what it passed on.
  const inDoubt = isSaving(options) && (status === 502 || status === 504);
  const words = inDoubt
    ? 'failure.noAnswer'
    : (FAILURE_WORDS[status] ?? (status >= 500 ? 'failure.serverError' : null));

  return new ApiError(
    status,
    problem.title ?? `Http.${status}`,
    problem.detail ?? (words ? i18next.t(words) : response.statusText),
  );
}

interface RequestOptions {
  readonly method?: string;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
  /** Set for the auth endpoints themselves, so a 401 does not trigger a refresh loop. */
  readonly skipRefresh?: boolean;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;

    // The firm and branch the tab works in, where the token grants them; the server
    // checks again, and takes the session's first where none is named.
    const firm = chosenFirm();
    const branch = chosenBranch();
    const inFirm = firm !== null && firmsOf(accessToken).includes(firm);
    const inBranch = branch !== null && branchesOf(accessToken).includes(branch);
    if (inFirm) headers['X-Erp-Firm'] = firm;
    if (inBranch) headers['X-Erp-Branch'] = branch;

    // One withdrawn while its screen is open: what is on the screen must not be saved
    // into whichever comes first instead.
    const withdrawn =
      (!inFirm && tabsOwn(FIRM_KEY) !== null) ||
      (!inBranch && tabsOwn(BRANCH_KEY) !== null);
    if (withdrawn && !options.skipRefresh) {
      throw new ApiError(
        403,
        'Session.WorkplaceWithdrawn',
        i18next.t('failure.workplaceWithdrawn'),
      );
    }
  }

  return received(options, () =>
    fetch(`${API_BASE_URL}/api/v1${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    }),
  );
}

/** How long a tab waits for another to finish renewing before it goes ahead by itself. */
const TURN_MS = 15_000;

/**
 * One tab at a time. Two woken together would present the same refresh token, which the
 * server cannot tell from a stolen one, and it would end the session for both.
 */
async function inTurn(work: () => Promise<boolean>): Promise<boolean> {
  if (!('locks' in navigator)) return work();

  let begun = false;
  try {
    return await navigator.locks.request(
      'erp.session',
      { signal: AbortSignal.timeout(TURN_MS) },
      () => {
        begun = true;
        return work();
      },
    );
  } catch (cause) {
    if (begun) throw cause;
    // The tab whose turn it was is asleep or stuck.
    return work();
  }
}

/** What the server answers a renewal with when it is the session that is over. */
const REFUSALS: readonly number[] = [400, 401, 403];

/**
 * Exchanges the stored refresh token for a new pair.
 *
 * Concurrent 401s share one in-flight attempt. Without that, three parallel
 * queries expiring together would each present the same refresh token, and the
 * server - correctly unable to tell reuse from theft - would revoke the entire
 * session family and sign the user out.
 *
 * False when the session is over. A server that cannot be reached, or is restarting,
 * says nothing about the session: that is thrown, and the next request tries again.
 */
let refreshInFlight: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  refreshInFlight ??= inTurn(async () => {
    const refreshToken = getStoredRefreshToken();

    if (!refreshToken) {
      return false;
    }

    const response = await send('/auth/refresh', {
      method: 'POST',
      // The tenant code travels with the refresh. Refresh arrives
      // unauthenticated and refresh tokens are tenant-scoped, so without it the
      // server cannot find the token at all.
      body: { refreshToken, tenantCode: getStoredTenantCode() },
      skipRefresh: true,
    });

    if (REFUSALS.includes(response.status)) {
      clearSession();
      return false;
    }

    if (!response.ok) throw await toApiError(response);

    const auth = await received<AuthenticationResponse>({}, () => response.json());

    // Somebody else has signed in on this device since. The session is theirs, for their
    // own tabs to go on with; what is on this screen is not saved in their name.
    if (person && claim(auth.accessToken, 'sub') !== person.id) {
      localStorage.setItem(REFRESH_TOKEN_KEY, auth.refreshToken);
      accessToken = null;
      return false;
    }

    setSession(auth);
    return true;
  }).finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

/**
 * Renews the session now, so its token carries the firms, branches and roles the user
 * holds at this moment rather than those they held at sign-in. False when it could not
 * be renewed: the session is over, or the server could not be asked just now.
 */
export function renewSession(): Promise<boolean> {
  return refreshSession().catch(() => false);
}

/** The firms and branches a renewal was already tried for, so one is not tried again. */
const renewedFor = new Set<string>();

/**
 * Renews the session once when the user holds a firm or branch the token does not
 * carry yet: one granted to them since they signed in. The server reads the firm and
 * branch from the token, so until it is renewed the new one cannot be switched to.
 * True when the session was renewed.
 */
export async function renewForGrants(
  held: readonly string[],
  granted: readonly string[],
): Promise<boolean> {
  const missing = held.filter((id) => !granted.includes(id));
  if (missing.length === 0 || !accessToken) return false;

  const key = [...missing].sort().join(',');
  if (renewedFor.has(key)) return false;
  renewedFor.add(key);

  try {
    return await refreshSession();
  } catch {
    // Not answered, so not tried: the next time it is asked for counts as the first.
    renewedFor.delete(key);
    return false;
  }
}

/** Issues a request, renewing the access token once if it has expired. */
export async function request<TResponse>(
  path: string,
  options: RequestOptions = {},
): Promise<TResponse> {
  let response = await send(path, options);

  if (response.status === 401 && !options.skipRefresh) {
    if (await refreshSession()) {
      response = await send(path, options);
    } else {
      sessionEnded?.();
    }
  }

  if (!response.ok) {
    throw await toApiError(response, options);
  }

  if (response.status === 204) return undefined as TResponse;

  // A 202 can come back empty (a push still waiting for the phone), so an empty
  // body reads as nothing rather than failing to parse.
  return received(options, async () => {
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as TResponse;
  });
}

/** Issues a request for a binary body - a program to download - renewing the token once if needed. */
export async function requestBlob(path: string): Promise<Blob> {
  let response = await send(path, {});

  if (response.status === 401) {
    if (await refreshSession()) {
      response = await send(path, {});
    } else {
      sessionEnded?.();
    }
  }

  if (!response.ok) {
    throw await toApiError(response);
  }

  return received({}, () => response.blob());
}

/** Signs in and records the session. */
export async function login(
  userName: string,
  password: string,
  tenantCode: string,
): Promise<AuthenticationResponse> {
  const auth = await request<AuthenticationResponse>('/auth/login', {
    method: 'POST',
    body: { userName, password, tenantCode: tenantCode || null },
    skipRefresh: true,
  });

  // A second factor still to pass: no tokens yet, only the ticket.
  if (auth.mfa) return auth;

  setSession(auth, tenantCode);
  return auth;
}

/** Finishes a sign-in with a code from an authenticator app or a backup code. */
export async function verifyMfaCode(
  challenge: MfaChallenge,
  factorId: string,
  code: string,
  tenantCode: string,
): Promise<AuthenticationResponse> {
  const auth = await request<AuthenticationResponse>('/auth/mfa/verify', {
    method: 'POST',
    body: { ticket: challenge.ticket, factorId, code },
    skipRefresh: true,
  });

  setSession(auth, tenantCode);
  return auth;
}

/** Sends a sign-in request to the phone behind a push factor. */
export function sendMfaPush(
  challenge: MfaChallenge,
  factorId: string,
): Promise<{ readonly pushTicket: string; readonly expiresAtUtc: string }> {
  return request('/auth/mfa/push', {
    method: 'POST',
    body: { ticket: challenge.ticket, factorId },
    skipRefresh: true,
  });
}

/** Asks whether the phone approved; signs in once it has. Null while still waiting. */
export async function pollMfaPush(
  challenge: MfaChallenge,
  pushTicket: string,
  tenantCode: string,
): Promise<AuthenticationResponse | null> {
  const auth = await request<AuthenticationResponse | undefined>('/auth/mfa/push/poll', {
    method: 'POST',
    body: { ticket: challenge.ticket, pushTicket },
    skipRefresh: true,
  });

  if (!auth?.accessToken) return null;

  setSession(auth, tenantCode);
  return auth;
}

/** Changes the signed-in user's password. */
export function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  return request('/auth/change-password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });
}

/** Signs out, revoking the refresh token server-side. */
export async function logout(): Promise<void> {
  // A tab whose session has ended has none to end. The one kept may be somebody else's.
  if (accessToken === null) {
    person = null;
    return;
  }

  const refreshToken = getStoredRefreshToken();

  if (refreshToken) {
    // Best effort. A failure here must not strand the user in a signed-in UI
    // when they have asked to leave, so the local session is cleared regardless.
    await request('/auth/logout', {
      method: 'POST',
      body: { refreshToken, tenantCode: getStoredTenantCode() },
      skipRefresh: true,
    }).catch(() => undefined);
  }

  clearSession();
  person = null;
}

/** Restores a session from a stored refresh token on first load. */
export async function restoreSession(): Promise<boolean> {
  if (!getStoredRefreshToken() || !(await refreshSession())) return false;

  settleWorkplace();
  return true;
}

/** What a user gives at their first sign-in. */
export interface CompleteProfileBody {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  /** The password they signed in with: needed where they are choosing their own. */
  readonly currentPassword?: string | null;
  readonly newPassword?: string | null;
}

/**
 * Completes a first sign-in: the user's email address and name, and their own password
 * where the one they were given has to go. The server answers with a fresh sign-in.
 */
export async function completeProfile(
  body: CompleteProfileBody,
): Promise<AuthenticationResponse> {
  const auth = await request<AuthenticationResponse>('/auth/complete-profile', {
    method: 'POST',
    body,
  });

  setSession(auth, getStoredTenantCode() ?? undefined);
  return auth;
}

/** Returns every permission code the signed-in user holds. */
export function fetchPermissions(): Promise<readonly string[]> {
  return request<readonly string[]>('/auth/permissions');
}

export interface UserProfile {
  readonly userId: string;
  readonly userName: string;
  readonly displayName: string;
  readonly email: string;
  readonly tenantId: string;
  readonly firmId: string | null;
  readonly branchId: string | null;
  readonly roles: readonly string[];
  readonly mustChangePassword: boolean;
}

/** Returns the signed-in user's profile details. */
export function fetchCurrentUserProfile(): Promise<UserProfile> {
  return request<UserProfile>('/auth/me');
}
