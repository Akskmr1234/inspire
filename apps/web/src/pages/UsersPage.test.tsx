import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { renderPage } from '@/test/renderPage';
import { UsersPage } from '@/pages/UsersPage';
import type { BranchSummary } from '@/lib/branches';
import type { FirmSummary } from '@/lib/firms';
import type { RoleSummary, SaveUser, UserSummary } from '@/lib/users';

/*
  A user's branches can lie in several firms. Each firm's are listed at once, under
  its name: a tick left on in a firm out of sight is a branch the user keeps without
  anybody having seen it.
*/

const createUser = vi.fn<(body: SaveUser) => Promise<UserSummary>>();
const updateUser = vi.fn<(id: string, body: SaveUser) => Promise<UserSummary>>();
const renewSession = vi.fn<() => Promise<boolean>>();
const resetMfa = vi.fn<(id: string) => Promise<{ readonly removed: number }>>();
let users: UserSummary[] = [];
/** The firm the session is working in; null where none is known. */
let here: string | null = null;
/** The branch it is working in; null where none is known. */
let hereBranch: string | null = null;

vi.mock('@/lib/users', async () => {
  const actual = await vi.importActual<typeof import('@/lib/users')>('@/lib/users');
  return {
    ...actual,
    listUsers: vi.fn(async () => users),
    listRoles: vi.fn(async () => roles),
    createUser: (body: SaveUser) => createUser(body),
    resetMfa: (id: string) => resetMfa(id),
    updateUser: (id: string, body: SaveUser) => updateUser(id, body),
  };
});

vi.mock('@/lib/firms', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firms')>('@/lib/firms');
  return { ...actual, listFirms: vi.fn(async () => firms) };
});

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    currentFirmId: () => here,
    currentBranchId: () => hereBranch,
    currentUserId: () => 'me',
    getStoredTenantCode: () => 'inspire',
    renewSession: () => renewSession(),
  };
});

const branch = (branchId: string, name: string): BranchSummary => ({
  branchId,
  code: branchId.toUpperCase(),
  name,
  nameArabic: null,
  isHeadOffice: name === 'Head Office',
  isActive: true,
  address: null,
  phone: null,
  email: null,
  userCount: 0,
});

const firm = (firmId: string, name: string, branches: BranchSummary[]): FirmSummary => ({
  firmId,
  code: firmId.toUpperCase(),
  name,
  nameArabic: null,
  baseCurrency: 'QAR',
  taxRegistrationNumber: null,
  isActive: true,
  userCount: 0,
  branches,
});

const firms: FirmSummary[] = [
  firm('inspire', 'Inspire Trading', [branch('ho1', 'Head Office')]),
  firm('marasim', 'Marasim', [branch('ho2', 'Head Office'), branch('mar', 'Marasim')]),
  firm('startech', 'Startech', [branch('st', 'Startech')]),
];

const role = (roleId: string, name: string): RoleSummary => ({
  roleId,
  name,
  description: '',
  isSystemRole: true,
  grantsAllPermissions: false,
  permissionCodes: [],
  restrictsMenu: false,
  menuCodes: [],
  userCount: 0,
});

const roles: RoleSummary[] = [
  { ...role('fa', 'Firm Administrator'), level: 'firm' },
  { ...role('bm', 'Branch Manager'), level: 'branch' },
  { ...role('se', 'Sales Executive'), level: 'staff' },
];

const user = (userId: string, branchIds: string[], roleIds: string[]): UserSummary => ({
  userId,
  userName: `${userId}@startech`,
  email: `${userId}@example.com`,
  displayName: userId,
  mobileNumber: null,
  isActive: true,
  mustChangePassword: false,
  isLockedOut: false,
  lastLoginAtUtc: null,
  roleIds,
  branchIds,
});

const echo = (body: SaveUser, userId = 'new'): UserSummary =>
  user(userId, [...(body.branchIds ?? [])], [...body.roleIds]);

beforeEach(() => {
  users = [];
  here = null;
  hereBranch = null;
  createUser.mockReset().mockImplementation(async (body) => echo(body));
  updateUser.mockReset().mockImplementation(async (id, body) => echo(body, id));
  renewSession.mockReset().mockResolvedValue(true);
});

const dialog = (): HTMLElement => screen.getByRole('dialog');
const firmGroup = (firmId: string): HTMLElement => {
  const group = dialog().querySelector<HTMLElement>(`[data-firm="${firmId}"]`);
  if (!group) throw new Error(`no branches of ${firmId}`);
  return group;
};

describe('UsersPage', () => {
  it('shows the people as the chain of administration, firm by firm and branch by branch', async () => {
    users = [
      user('amal', ['ho2', 'mar'], ['fa']),
      user('basim', ['mar'], ['bm']),
      user('sami', ['mar'], ['se']),
    ];
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click(await screen.findByRole('button', { name: 'Hierarchy' }));

    const marasim = screen
      .getByRole('heading', { name: 'Marasim', level: 2 })
      .closest('section')!;
    const administrators =
      within(marasim).getByText('Firm administrators').parentElement!;
    expect(within(administrators).getByText('amal')).toBeTruthy();

    const branch = within(marasim).getByRole('heading', {
      name: 'Marasim',
      level: 3,
    }).parentElement!;
    expect(
      within(within(branch).getByText('Branch managers').parentElement!).getByText(
        'basim',
      ),
    ).toBeTruthy();
    expect(
      within(within(branch).getByText('Staff').parentElement!).getByText('sami'),
    ).toBeTruthy();

    // Anybody shown opens for editing.
    await userEvents.click(within(branch).getByText('sami'));
    expect(
      within(screen.getByRole('dialog')).getByDisplayValue('sami@startech'),
    ).toBeTruthy();
  });

  it('offers only the roles the person signed in may give', async () => {
    const limited = roles.map((each) => ({
      ...each,
      isAssignable: each.level === 'staff',
    }));
    const { listRoles } = await import('@/lib/users');
    vi.mocked(listRoles).mockResolvedValueOnce(limited);
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click(await screen.findByRole('button', { name: 'New user' }));

    const box = (name: RegExp): HTMLInputElement =>
      within(screen.getByRole('dialog')).getByRole('checkbox', {
        name,
      }) as HTMLInputElement;
    expect(box(/^Sales Executive/).disabled).toBe(false);
    expect(box(/^Branch Manager/).disabled).toBe(true);
    expect(box(/^Firm Administrator/).disabled).toBe(true);
  });

  it('starts a new user in the branch being worked in, and no other', async () => {
    here = 'marasim';
    hereBranch = 'mar';
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click(await screen.findByRole('button', { name: 'New user' }));

    const ticked = within(dialog())
      .getAllByRole('checkbox', { checked: true })
      .map((box) => box.closest('label')?.textContent);
    // The branch, and that the account is in use.
    expect(ticked).toEqual(['MarasimMAR', 'May sign in']);
    // What the ticks decide is said beside them.
    expect(within(dialog()).getByText(/of these alone/)).toBeTruthy();
  });

  it('starts a new user in the firm’s branches where the branch worked in is not known', async () => {
    here = 'marasim';
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click(await screen.findByRole('button', { name: 'New user' }));

    for (const box of within(firmGroup('marasim')).getAllByRole('checkbox')) {
      expect((box as HTMLInputElement).checked).toBe(true);
    }
    for (const firmId of ['inspire', 'startech']) {
      for (const box of within(firmGroup(firmId)).getAllByRole('checkbox')) {
        expect((box as HTMLInputElement).checked).toBe(false);
      }
    }
  });

  it('lists every firm’s branches at once, and sends only those left ticked', async () => {
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click(await screen.findByRole('button', { name: 'New user' }));

    // No firm to choose first: all three are there, every branch ticked.
    for (const firmId of ['inspire', 'marasim', 'startech']) {
      for (const box of within(firmGroup(firmId)).getAllByRole('checkbox')) {
        expect((box as HTMLInputElement).checked).toBe(true);
      }
    }
    expect(within(dialog()).queryByRole('combobox')).toBeNull();

    // Startech only: the other two firms emptied, each with one press.
    await userEvents.click(
      within(firmGroup('inspire')).getByRole('button', {
        name: /No branch of Inspire Trading/,
      }),
    );
    await userEvents.click(
      within(firmGroup('marasim')).getByRole('button', { name: /No branch of Marasim/ }),
    );
    expect(within(firmGroup('marasim')).getByText('0 of 2')).toBeTruthy();

    await userEvents.type(
      within(dialog()).getByRole('textbox', { name: /^User name/ }),
      'shajeer@startech',
    );
    await userEvents.type(
      within(dialog()).getByRole('textbox', { name: /^Name/ }),
      'Shajeer',
    );
    await userEvents.type(
      within(dialog()).getByRole('textbox', { name: /^Email/ }),
      'shajeer@example.com',
    );
    await userEvents.type(
      within(dialog()).getByLabelText(/^Starting password/),
      'Start123',
    );
    await userEvents.click(
      within(dialog()).getByRole('checkbox', { name: /^Firm Administrator/ }),
    );
    await userEvents.click(within(dialog()).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(createUser).toHaveBeenCalledTimes(1));
    expect(createUser.mock.calls[0]?.[0]).toMatchObject({
      userName: 'shajeer@startech',
      password: 'Start123',
      roleIds: ['fa'],
      branchIds: ['st'],
    });

    // What to pass on: the company code they sign in to, not only the user name.
    expect(
      await screen.findByText(/They sign in with company code inspire, user name/),
    ).toBeTruthy();
    // Somebody else's account: this session is left as it is.
    expect(renewSession).not.toHaveBeenCalled();
  });

  it('gives a firm all its branches back with one press, and keeps other firms’ ticks', async () => {
    users = [user('shajeer', ['ho1', 'st'], ['fa'])];
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);

    expect(within(firmGroup('marasim')).getByText('0 of 2')).toBeTruthy();
    await userEvents.click(
      within(firmGroup('marasim')).getByRole('button', {
        name: /Every branch of Marasim/,
      }),
    );
    await userEvents.click(within(firmGroup('startech')).getByRole('checkbox'));
    await userEvents.click(
      within(dialog()).getByRole('checkbox', { name: /^Firm Administrator/ }),
    );
    await userEvents.click(
      within(dialog()).getByRole('checkbox', { name: /^Sales Executive/ }),
    );
    await userEvents.click(within(dialog()).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    const [id, body] = updateUser.mock.calls[0]!;
    expect(id).toBe('shajeer');
    expect([...(body.branchIds ?? [])].sort()).toEqual(['ho1', 'ho2', 'mar']);
    expect(body.roleIds).toEqual(['se']);
  });

  it('renews the session when you save your own account, so its changes apply at once', async () => {
    users = [user('me', ['ho1'], ['fa'])];
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);
    await userEvents.click(within(firmGroup('startech')).getByRole('checkbox'));
    await userEvents.click(within(dialog()).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(renewSession).toHaveBeenCalledTimes(1));
    expect(updateUser.mock.calls[0]?.[1].branchIds).toEqual(['ho1', 'st']);
  });

  it('says a two-step reset was refused as a refusal, not in the colour of one done', async () => {
    const userEvents = userEvent.setup();
    users = [user('ann', ['st-1'], ['bm'])];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    resetMfa.mockRejectedValueOnce(new Error('Ann signs in without a second step.'));
    renderPage(<UsersPage />);

    const reset = (await screen.findAllByRole('button', { name: 'Reset 2FA' }))[0]!;
    await userEvents.click(reset);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Ann signs in without a second step.',
    );

    resetMfa.mockResolvedValueOnce({ removed: 1 });
    await userEvents.click(reset);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    vi.restoreAllMocks();
  });

  it('shows the starting password on request, to check what was typed', async () => {
    const userEvents = userEvent.setup();
    renderPage(<UsersPage />);

    await userEvents.click(await screen.findByRole('button', { name: 'New user' }));
    const password = within(dialog()).getByLabelText(/^Starting password/);
    await userEvents.type(password, 'Start123');
    expect(password.getAttribute('type')).toBe('password');

    await userEvents.click(
      within(dialog()).getByRole('button', { name: 'Show password' }),
    );
    expect(password.getAttribute('type')).toBe('text');
    expect((password as HTMLInputElement).value).toBe('Start123');
  });
});
