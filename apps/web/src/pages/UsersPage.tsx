import { useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { GridAction } from '@/components/DataGrid';
import { PageHeading } from '@/components/PageHeading';
import { Modal, ModalButton } from '@/components/Modal';
import { Spinner } from '@/components/ReportFrame';
import { CheckField, Field, TextField } from '@/components/Form';
import { ActiveBadge } from '@/components/StatusBadge';
import { IconEye, IconEyeOff } from '@/components/icons';
import {
  currentBranchId,
  currentFirmId,
  currentUserId,
  getStoredTenantCode,
  renewSession,
  type ApiError,
} from '@/lib/api';
import {
  createUser,
  listRoles,
  listUsers,
  resetMfa,
  resetPassword,
  levelOf,
  updateUser,
  type RoleLevel,
  type RoleSummary,
  type UserSummary,
} from '@/lib/users';
import { listFirms, type FirmSummary } from '@/lib/firms';
import { useMay } from '@/lib/rights';
import { useSession } from '@/stores/session';
import { localMoment } from '@/lib/dates';

/**
 * Who may sign in, and with which roles.
 *
 * A user is created with a starting password they have to change at their first
 * sign-in, so whoever typed it is never left holding a working one. The roles are what
 * decide what they may do and which menus they see; those are set on the roles screen.
 */
export function UsersPage(): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const may = useMay('platform:user');

  const [editing, setEditing] = useState<UserSummary | 'new' | null>(null);
  const [resetting, setResetting] = useState<UserSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const users = useQuery<readonly UserSummary[], ApiError>({
    queryKey: ['platform-users'],
    queryFn: listUsers,
  });

  const roles = useQuery<readonly RoleSummary[], ApiError>({
    queryKey: ['platform-roles'],
    queryFn: listRoles,
  });

  const firms = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['platform-firms'],
    queryFn: listFirms,
  });

  const roleName = (id: string): string =>
    roles.data?.find((role) => role.roleId === id)?.name ?? '…';

  // Each branch's firm, so a user's firms follow from the branches they hold.
  const [firmFilter, setFirmFilter] = useState('');
  // The people as a list, or as the chain of administration: firm, branch, and who
  // answers to whom in each.
  const [view, setView] = useState<'list' | 'hierarchy'>('list');
  const [branchFilter, setBranchFilter] = useState('');
  const [search, setSearch] = useState('');
  const branchIndex = useMemo(() => {
    const index = new Map<string, { firmId: string; firm: string; branch: string }>();
    for (const firm of firms.data ?? []) {
      for (const branch of firm.branches) {
        index.set(branch.branchId, {
          firmId: firm.firmId,
          firm: firm.name,
          branch: branch.name,
        });
      }
    }
    return index;
  }, [firms.data]);
  const placesOf = (user: UserSummary): { firms: string; branches: string } => {
    const held = user.branchIds.flatMap((id) => branchIndex.get(id) ?? []);
    return {
      firms: [...new Set(held.map((place) => place.firm))].join(', ') || '—',
      branches: held.map((place) => place.branch).join(', ') || '—',
    };
  };
  const filterBranches =
    firms.data?.find((firm) => firm.firmId === firmFilter)?.branches ??
    (firms.data ?? []).flatMap((firm) => firm.branches);
  const shown = (users.data ?? []).filter(
    (user) =>
      (firmFilter === '' ||
        user.branchIds.some((id) => branchIndex.get(id)?.firmId === firmFilter)) &&
      (branchFilter === '' || user.branchIds.includes(branchFilter)) &&
      [user.displayName, user.userName, user.email].some((text) =>
        text?.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );

  const done = (message: string): void => {
    setEditing(null);
    setResetting(null);
    setError(null);
    setNotice(message);
    void queryClient.invalidateQueries({ queryKey: ['platform-users'] });
    void queryClient.invalidateQueries({ queryKey: ['platform-roles'] });
    void queryClient.invalidateQueries({ queryKey: ['platform-firms'] });
  };

  const lastLogin = (user: UserSummary): string =>
    user.lastLoginAtUtc ? localMoment(user.lastLoginAtUtc) : '—';

  const actions = (user: UserSummary): React.ReactNode =>
    may('edit') && (
      <>
        <button
          type="button"
          onClick={() => setEditing(user)}
          className="row-action row-action-neutral"
        >
          {t('common.edit')}
        </button>
        <button
          type="button"
          onClick={() => setResetting(user)}
          className="row-action row-action-neutral"
        >
          {t('users.resetPassword')}
        </button>
        <button
          type="button"
          onClick={() => {
            if (!window.confirm(t('users.resetMfaConfirm', { name: user.displayName })))
              return;
            setError(null);
            setNotice(null);
            void resetMfa(user.userId).then(
              ({ removed }) => setNotice(t('users.resetMfaDone', { count: removed })),
              (cause: unknown) =>
                setError(cause instanceof Error ? cause.message : String(cause)),
            );
          }}
          className="row-action row-action-neutral"
        >
          {t('users.resetMfa')}
        </button>
      </>
    );

  return (
    <section className="page">
      <PageHeading
        title={t('users.title')}
        actions={
          may('create') && (
            <GridAction label={t('users.new')} onClick={() => setEditing('new')} />
          )
        }
      />

      {notice && (
        <p className="alert-success flex items-center gap-3">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ms-auto text-xs font-medium underline underline-offset-2"
          >
            {t('common.dismiss')}
          </button>
        </p>
      )}

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      {users.isPending && <Spinner />}
      {users.isError && (
        <p role="alert" className="alert-error">
          {users.error.detail || users.error.code}
        </p>
      )}

      {users.data && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="field w-full sm:w-64">
            <span className="field-label">{t('users.search')}</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('users.searchHint')}
              className="field-input"
            />
          </label>
          {(firms.data?.length ?? 0) > 1 && (
            <label className="field w-full sm:w-56">
              <span className="field-label">{t('users.firm')}</span>
              <select
                value={firmFilter}
                onChange={(event) => {
                  setFirmFilter(event.target.value);
                  setBranchFilter('');
                }}
                className="field-input"
              >
                <option value="">{t('users.allFirms')}</option>
                {firms.data?.map((firm) => (
                  <option key={firm.firmId} value={firm.firmId}>
                    {firm.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(firms.data?.length ?? 0) > 0 && (
            <label className="field w-full sm:w-56">
              <span className="field-label">{t('users.branch')}</span>
              <select
                value={branchFilter}
                onChange={(event) => setBranchFilter(event.target.value)}
                className="field-input"
              >
                <option value="">{t('users.allBranches')}</option>
                {filterBranches.map((branch) => (
                  <option key={branch.branchId} value={branch.branchId}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {users.data && (
        <div
          role="group"
          aria-label={t('users.view')}
          className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5"
        >
          {(['list', 'hierarchy'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={view === choice}
              onClick={() => setView(choice)}
              className={
                view === choice
                  ? 'rounded-md bg-surface px-3 py-1 text-sm font-medium text-ink shadow-xs'
                  : 'rounded-md px-3 py-1 text-sm text-ink-muted hover:text-ink'
              }
            >
              {t(`users.views.${choice}`)}
            </button>
          ))}
        </div>
      )}

      {users.data && view === 'hierarchy' && (
        <Hierarchy
          users={shown}
          roles={roles.data ?? []}
          firms={(firms.data ?? []).filter(
            (firm) => firmFilter === '' || firm.firmId === firmFilter,
          )}
          branchFilter={branchFilter}
          onOpen={may('edit') ? setEditing : null}
        />
      )}

      {users.data && view === 'list' && (
        <>
          {/*
            A card a user below 1280px, the table only where its seven columns fit.
            Scrolled sideways, they left the roles, the status and both buttons off
            the screen on a phone and still the buttons on a laptop, so the one thing
            anybody comes here to do — edit somebody or reset their password — took a
            sideways drag to find.
          */}
          <ul className="grid gap-2 sm:grid-cols-2 xl:hidden">
            {shown.map((user) => (
              <li key={user.userId} className="card card-body space-y-3 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">
                      {user.displayName}
                    </p>
                    <p className="font-mono text-xs text-ink-muted [overflow-wrap:anywhere]">
                      {user.userName}
                    </p>
                  </div>
                  <ActiveBadge isActive={user.isActive} />
                </div>

                <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
                  {user.email && (
                    <>
                      <dt className="text-xs tracking-wide text-ink-muted uppercase">
                        {t('users.email')}
                      </dt>
                      <dd className="min-w-0 text-end text-ink [overflow-wrap:anywhere]">
                        {user.email}
                      </dd>
                    </>
                  )}
                  <dt className="text-xs tracking-wide text-ink-muted uppercase">
                    {t('users.roles')}
                  </dt>
                  <dd className="min-w-0 text-end text-ink [overflow-wrap:anywhere]">
                    {user.roleIds.map(roleName).join(', ') || '—'}
                  </dd>
                  <dt className="text-xs tracking-wide text-ink-muted uppercase">
                    {t('users.firm')}
                  </dt>
                  <dd className="min-w-0 text-end text-ink [overflow-wrap:anywhere]">
                    {placesOf(user).firms}
                  </dd>
                  <dt className="text-xs tracking-wide text-ink-muted uppercase">
                    {t('users.branch')}
                  </dt>
                  <dd className="min-w-0 text-end text-ink [overflow-wrap:anywhere]">
                    {placesOf(user).branches}
                  </dd>
                  <dt className="text-xs tracking-wide text-ink-muted uppercase">
                    {t('users.lastLogin')}
                  </dt>
                  <dd className="min-w-0 text-end text-ink-muted">{lastLogin(user)}</dd>
                </dl>

                {(user.mustChangePassword || user.isLockedOut) && <Flags user={user} />}

                {may('edit') && (
                  <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                    {actions(user)}
                  </div>
                )}
              </li>
            ))}
          </ul>

          <div className="table-wrap hidden xl:block">
            <table className="table min-w-[48rem] text-sm">
              <thead>
                <tr>
                  <th className="text-start">{t('users.displayName')}</th>
                  <th className="text-start">{t('users.email')}</th>
                  <th className="text-start">{t('users.roles')}</th>
                  <th className="text-start">{t('users.firm')}</th>
                  <th className="text-start">{t('users.branch')}</th>
                  <th className="text-start">{t('users.status')}</th>
                  <th className="text-start">{t('users.lastLogin')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((user) => (
                  <tr key={user.userId}>
                    <td>
                      <span className="block font-medium">{user.displayName}</span>
                      <span className="block font-mono text-xs text-ink-muted">
                        {user.userName}
                      </span>
                    </td>
                    <td className="text-ink-muted [overflow-wrap:anywhere]">
                      {user.email ?? '—'}
                    </td>
                    <td>{user.roleIds.map(roleName).join(', ')}</td>
                    <td>{placesOf(user).firms}</td>
                    <td className="min-w-40 text-ink-muted">{placesOf(user).branches}</td>
                    <td>
                      <span className="inline-flex flex-wrap items-center gap-1">
                        <ActiveBadge isActive={user.isActive} />
                        <Flags user={user} />
                      </span>
                    </td>
                    <td className="text-ink-muted whitespace-nowrap">
                      {lastLogin(user)}
                    </td>
                    <td>
                      <span className="ms-auto flex max-w-48 flex-wrap justify-end gap-1">
                        {actions(user)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editing && roles.data && (
        <UserDialog
          user={editing === 'new' ? null : editing}
          roles={roles.data}
          firms={firms.data}
          onClose={() => setEditing(null)}
          onSaved={done}
        />
      )}

      {resetting && (
        <ResetPasswordDialog
          user={resetting}
          onClose={() => setResetting(null)}
          onDone={done}
        />
      )}
    </section>
  );
}

/**
 * The people as the chain of administration: each firm's administrators, then each branch's
 * manager and staff. The company's own administrators head it, where they are shown at all -
 * only to each other. Anybody shown opens for editing.
 */
function Hierarchy({
  users,
  roles,
  firms,
  branchFilter,
  onOpen,
}: {
  readonly users: readonly UserSummary[];
  readonly roles: readonly RoleSummary[];
  readonly firms: readonly FirmSummary[];
  readonly branchFilter: string;
  /** Null for somebody who may see the people and not change them. */
  readonly onOpen: ((user: UserSummary) => void) | null;
}): React.JSX.Element {
  const { t } = useTranslation();
  const level = (user: UserSummary): RoleLevel => levelOf(user.roleIds, roles);
  const roleNames = (user: UserSummary): string =>
    user.roleIds
      .map((id) => roles.find((role) => role.roleId === id)?.name)
      .filter(Boolean)
      .join(', ');

  const company = users.filter((user) => level(user) === 'company');

  const people = (
    title: string,
    list: readonly UserSummary[],
  ): React.JSX.Element | null =>
    list.length === 0 ? null : (
      <div className="space-y-1.5">
        <p className="text-[11px] font-semibold tracking-wide text-ink-subtle uppercase">
          {title}
        </p>
        <ul className="flex flex-wrap gap-2">
          {list.map((user) => (
            <li key={user.userId}>
              <button
                type="button"
                disabled={onOpen === null}
                onClick={() => onOpen?.(user)}
                className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-start transition enabled:hover:border-brand-500 enabled:hover:bg-surface-2"
                title={roleNames(user)}
              >
                <span
                  aria-hidden="true"
                  className={clsx(
                    'size-2 shrink-0 rounded-full',
                    user.isActive ? 'bg-emerald-500' : 'bg-line-strong',
                  )}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-ink">
                    {user.displayName}
                  </span>
                  <span className="block truncate text-xs text-ink-muted">
                    {roleNames(user) || '—'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <div className="space-y-4">
      {company.length > 0 && (
        <section className="card card-body">
          {people(t('users.levels.companyPeople'), company)}
        </section>
      )}

      {firms.map((firm) => {
        const inFirm = (user: UserSummary): boolean =>
          user.branchIds.some((id) =>
            firm.branches.some((branch) => branch.branchId === id),
          );
        const administrators = users.filter(
          (user) => level(user) === 'firm' && inFirm(user),
        );
        const branches = firm.branches.filter(
          (branch) => branchFilter === '' || branch.branchId === branchFilter,
        );

        return (
          <section key={firm.firmId} className="card card-body space-y-4">
            <h2 className="text-base font-semibold text-ink">{firm.name}</h2>
            {people(t('users.levels.firmPeople'), administrators)}

            <div className="grid gap-3 border-s-2 border-line ps-4 lg:grid-cols-2">
              {branches.map((branch) => {
                const here = users.filter((user) =>
                  user.branchIds.includes(branch.branchId),
                );
                const managers = here.filter((user) => level(user) === 'branch');
                const staff = here.filter((user) => level(user) === 'staff');

                return (
                  <div
                    key={branch.branchId}
                    className="space-y-3 rounded-xl border border-line bg-surface-2 p-3"
                  >
                    <h3 className="text-sm font-semibold text-ink">{branch.name}</h3>
                    {people(t('users.levels.branchPeople'), managers)}
                    {people(t('users.levels.staffPeople'), staff)}
                    {managers.length === 0 && staff.length === 0 && (
                      <p className="text-xs text-ink-muted">{t('users.nobodyHere')}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** What else stands in the way of a user signing in, beside the account being active. */
function Flags({ user }: { readonly user: UserSummary }): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {user.mustCompleteProfile === true && (
        <span className="text-[11px] text-ink-muted">
          {t('users.awaitingFirstSignIn')}
        </span>
      )}
      {user.mustChangePassword && user.mustCompleteProfile !== true && (
        <span className="text-[11px] text-ink-muted">{t('users.mustChange')}</span>
      )}
      {user.isLockedOut && (
        <span className="text-[11px] text-red-600 dark:text-red-400">
          {t('users.lockedOut')}
        </span>
      )}
    </span>
  );
}

function UserDialog({
  user,
  roles,
  firms,
  onClose,
  onSaved,
}: {
  readonly user: UserSummary | null;
  readonly roles: readonly RoleSummary[];
  /** Every firm with its branches; undefined while they load, when the user's are left alone. */
  readonly firms: readonly FirmSummary[] | undefined;
  readonly onClose: () => void;
  readonly onSaved: (message: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  // Nobody below the company's administrators changes their own roles: the server refuses
  // it, as the way to climb past whoever put them where they are.
  const companyAdministrator = useSession((state) => state.permissions.has('*'));
  const ownRolesLocked =
    user !== null && user.userId === currentUserId() && !companyAdministrator;

  const [userName, setUserName] = useState(user?.userName ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [mobile, setMobile] = useState(user?.mobileNumber ?? '');
  const [password, setPassword] = useState('');
  const [roleIds, setRoleIds] = useState<readonly string[]>(user?.roleIds ?? []);
  const [active, setActive] = useState(user?.isActive ?? true);
  // A new user starts in the branch being worked in, and no other: tick more to give them
  // those too. A branch is what they may see as well as where they work, and starting in
  // every one made each new user free of them all unless somebody thought to untick them.
  const [branchIds, setBranchIds] = useState<readonly string[] | null>(
    user?.branchIds ?? null,
  );
  const branches = firms?.flatMap((firm) => firm.branches);
  const queryClient = useQueryClient();
  const hereFirm = currentFirmId();
  const hereBranch = currentBranchId();
  const started = (firms ?? [])
    .filter((firm) => firm.isActive && (hereFirm === null || firm.firmId === hereFirm))
    .flatMap((firm) => firm.branches)
    .filter((branch) => branch.isActive)
    .map((branch) => branch.branchId);
  const chosenBranches =
    branchIds ??
    (hereBranch !== null && started.includes(hereBranch) ? [hereBranch] : started);

  const save = useMutation<UserSummary, ApiError>({
    mutationFn: () => {
      const body = {
        userName: userName.trim(),
        email: email.trim() || null,
        displayName: displayName.trim() || null,
        mobileNumber: mobile.trim() || null,
        password: user ? null : password,
        roleIds,
        isActive: active,
        // Only once the branches are known: sent blind, a list would take some away.
        branchIds: branches ? chosenBranches : null,
      };

      return user ? updateUser(user.userId, body) : createUser(body);
    },
    onSuccess: async (saved) => {
      // Your own account: the session renews at once, so the firms, branches and
      // menus it changed are there now, not at the next sign-in.
      if (saved.userId === currentUserId() && (await renewSession())) {
        for (const key of ['menu', 'my-firms', 'my-branches']) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
      }

      if (user) {
        onSaved(t('users.updatedNotice', { name: saved.userName }));
        return;
      }

      // What they sign in with, to pass on: the company code is the one this device
      // signed in to, and can be left blank where there is only the one company.
      const company = getStoredTenantCode();
      onSaved(
        company
          ? t('users.createdSignIn', { name: saved.userName, company })
          : t('users.createdNotice', { name: saved.userName }),
      );
    },
  });

  const toggleRole = (id: string): void =>
    setRoleIds((current) =>
      current.includes(id)
        ? current.filter((candidate) => candidate !== id)
        : [...current, id],
    );

  const toggleBranch = (id: string): void =>
    setBranchIds(
      chosenBranches.includes(id)
        ? chosenBranches.filter((candidate) => candidate !== id)
        : [...chosenBranches, id],
    );

  /** Every branch of a firm, or none of them. */
  const setFirm = (firm: FirmSummary, all: boolean): void => {
    const ids = firm.branches.map((branch) => branch.branchId);
    setBranchIds(
      all
        ? [...new Set([...chosenBranches, ...ids])]
        : chosenBranches.filter((id) => !ids.includes(id)),
    );
  };

  return (
    <Modal
      title={user ? t('users.editTitle', { name: user.userName }) : t('users.new')}
      size="form"
      onClose={onClose}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label={t('users.userName')}
          value={userName}
          onChange={setUserName}
          disabled={user !== null}
          required
          maxLength={100}
        />
        <TextField
          label={t('users.displayName')}
          value={displayName}
          onChange={setDisplayName}
          maxLength={100}
          {...(user ? {} : { hint: t('users.givenAtFirstSignIn') })}
        />
        <TextField
          label={t('users.email')}
          type="email"
          value={email}
          onChange={setEmail}
          maxLength={256}
          {...(user ? {} : { hint: t('users.givenAtFirstSignIn') })}
        />
        <TextField
          label={t('users.mobile')}
          type="tel"
          value={mobile}
          onChange={setMobile}
          maxLength={30}
        />
        {!user && (
          <StartingPassword
            label={t('users.password')}
            value={password}
            onChange={setPassword}
            className="sm:col-span-2"
          />
        )}
      </div>

      <fieldset className="space-y-1.5">
        <legend className="field-label">{t('users.roles')}</legend>
        {ownRolesLocked && (
          <p className="text-xs text-ink-muted">{t('users.ownRolesLocked')}</p>
        )}
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {roles.map((role) => {
            // Only a role below your own can be given or taken away: the server refuses
            // the rest, so they are shown, as the user holds them, but not offered.
            const locked = ownRolesLocked || role.isAssignable === false;
            return (
              <label
                key={role.roleId}
                className={clsx('field-check items-start', locked && 'opacity-60')}
              >
                <input
                  type="checkbox"
                  checked={roleIds.includes(role.roleId)}
                  disabled={locked}
                  onChange={() => toggleRole(role.roleId)}
                />
                <span>
                  <span className="font-medium">{role.name}</span>
                  {role.level && (
                    <span className="ms-1.5 inline-block rounded bg-surface-3 px-1 py-0.5 text-[10px] leading-tight font-semibold text-ink-muted uppercase">
                      {t(`users.levels.${role.level}`)}
                    </span>
                  )}
                  {role.description && (
                    <span className="bidi-text mt-0.5 block text-xs text-ink-muted">
                      {role.description}
                    </span>
                  )}
                  {role.isAssignable === false && !ownRolesLocked && (
                    <span className="block text-xs text-ink-subtle">
                      {t('users.notAssignable')}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {firms && branches && branches.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="field-label">{t('users.branches')}</legend>
          {/*
            Every firm's branches at once, under the firm's name. A tick in a firm out
            of sight would stay on unseen - and a new user starts in every branch of
            every firm - so nothing the user holds is ever hidden.
          */}
          {firms.map((firm) => {
            const held = firm.branches.filter((branch) =>
              chosenBranches.includes(branch.branchId),
            ).length;
            const all = held === firm.branches.length;

            return (
              <div
                key={firm.firmId}
                data-firm={firm.firmId}
                className={
                  firms.length > 1
                    ? 'space-y-1.5 rounded-xl border border-line p-2.5'
                    : 'space-y-1'
                }
              >
                {firms.length > 1 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-ink">
                      <bdi>{firm.name}</bdi>
                      <span className="ms-1.5 inline-block text-xs font-normal text-ink-muted">
                        {t('users.branchesHeld', { held, count: firm.branches.length })}
                        {!firm.isActive ? ` · ${t('branches.inactive')}` : ''}
                      </span>
                    </span>
                    {firm.branches.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFirm(firm, !all)}
                        aria-label={t(all ? 'users.noneOf' : 'users.allOf', {
                          firm: firm.name,
                        })}
                        className="shrink-0 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
                      >
                        {t(all ? 'users.none' : 'users.all')}
                      </button>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {firm.branches.map((branch) => (
                    <label key={branch.branchId} className="field-check items-start">
                      <input
                        type="checkbox"
                        checked={chosenBranches.includes(branch.branchId)}
                        onChange={() => toggleBranch(branch.branchId)}
                      />
                      <span>
                        <span className="font-medium">{branch.name}</span>
                        <span className="block text-xs text-ink-muted">
                          {branch.code}
                          {branch.isHeadOffice ? ` · ${t('branches.headOffice')}` : ''}
                          {!branch.isActive ? ` · ${t('branches.inactive')}` : ''}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
          <span className="field-hint">{t('users.branchesHint')}</span>
        </fieldset>
      )}

      <CheckField label={t('users.active')} checked={active} onChange={setActive} />

      {save.isError && (
        <p role="alert" className="alert-error">
          {save.error.detail || save.error.code}
        </p>
      )}

      <div className="form-actions">
        <ModalButton onClick={onClose}>{t('common.cancel')}</ModalButton>
        <ModalButton
          primary
          disabled={
            save.isPending ||
            userName.trim() === '' ||
            roleIds.length === 0 ||
            (branches !== undefined &&
              branches.length > 0 &&
              chosenBranches.length === 0) ||
            (!user && password.length === 0)
          }
          onClick={() => save.mutate()}
        >
          {save.isPending ? t('common.saving') : t('common.save')}
        </ModalButton>
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({
  user,
  onClose,
  onDone,
}: {
  readonly user: UserSummary;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');

  const reset = useMutation<void, ApiError>({
    mutationFn: () => resetPassword(user.userId, password),
    onSuccess: () => onDone(t('users.resetNotice', { name: user.userName })),
  });

  return (
    <Modal
      title={t('users.resetTitle', { name: user.userName })}
      size="form"
      onClose={onClose}
    >
      <StartingPassword
        label={t('users.newPassword')}
        value={password}
        onChange={setPassword}
        autoFocus
      />

      {reset.isError && (
        <p role="alert" className="alert-error">
          {reset.error.detail || reset.error.code}
        </p>
      )}

      <div className="form-actions">
        <ModalButton onClick={onClose}>{t('common.cancel')}</ModalButton>
        <ModalButton
          primary
          disabled={reset.isPending || password.length === 0}
          onClick={() => reset.mutate()}
        >
          {t('users.resetPassword')}
        </ModalButton>
      </div>
    </Modal>
  );
}

/**
 * A starting password, with a button to show it: typed on a phone, where a slip of
 * the thumb goes unseen behind the dots, a new user would otherwise be handed a
 * password nobody knows.
 */
function StartingPassword({
  label,
  value,
  onChange,
  autoFocus = false,
  className = '',
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoFocus?: boolean;
  readonly className?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const id = useId();
  const [shown, setShown] = useState(false);

  return (
    <Field label={label} required htmlFor={id} className={className}>
      <div className="relative">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={value}
          maxLength={12}
          onChange={(event) => onChange(event.target.value)}
          className="field-input w-full pe-10"
        />
        <button
          type="button"
          onClick={() => setShown((current) => !current)}
          aria-label={t(shown ? 'users.hidePassword' : 'users.showPassword')}
          title={t(shown ? 'users.hidePassword' : 'users.showPassword')}
          className="absolute inset-y-0 end-2 my-auto grid size-7 place-items-center rounded text-ink-subtle transition hover:text-ink"
        >
          {shown ? <IconEyeOff className="size-4" /> : <IconEye className="size-4" />}
        </button>
      </div>
      <span className="field-hint">{t('users.passwordHint')}</span>
    </Field>
  );
}
