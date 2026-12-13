import { request } from '@/lib/api';

/** A user as the administration screen lists them. */
export interface UserSummary {
  readonly userId: string;
  readonly userName: string;
  /** None until the user gives it at their first sign-in. */
  readonly email: string | null;
  readonly displayName: string;
  readonly mobileNumber: string | null;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  /** Whether their first sign-in, giving their email address and name, is still to come. */
  readonly mustCompleteProfile?: boolean;
  readonly isLockedOut: boolean;
  readonly lastLoginAtUtc: string | null;
  readonly roleIds: readonly string[];
  /** The branches they may work in. */
  readonly branchIds: readonly string[];
}

/** A role, with what it may do and the menus it shows. */
export interface RoleSummary {
  readonly roleId: string;
  readonly name: string;
  readonly description: string;
  readonly isSystemRole: boolean;
  readonly grantsAllPermissions: boolean;
  readonly permissionCodes: readonly string[];
  /** False: the role shows every menu its permissions reach. */
  readonly restrictsMenu: boolean;
  readonly menuCodes: readonly string[];
  readonly userCount: number;
  /** Where it stands in the chain of administration, read from what it may do. */
  readonly level?: RoleLevel;
  /** Whether the person signed in may give it: only roles below their own. */
  readonly isAssignable?: boolean;
}

/** The chain of administration, from the company's administrators down to the staff. */
export type RoleLevel = 'company' | 'firm' | 'branch' | 'staff';

/** The levels in order, highest first. */
export const ROLE_LEVELS: readonly RoleLevel[] = ['company', 'firm', 'branch', 'staff'];

/** Where somebody holding these roles stands: the highest of them, or staff for none. */
export function levelOf(
  roleIds: readonly string[],
  roles: readonly RoleSummary[],
): RoleLevel {
  let best = ROLE_LEVELS.length - 1;
  for (const id of roleIds) {
    const level = roles.find((role) => role.roleId === id)?.level ?? 'staff';
    best = Math.min(best, ROLE_LEVELS.indexOf(level));
  }
  return ROLE_LEVELS[best] ?? 'staff';
}

/** One permission a role can grant: `module:resource:verb`. */
export interface PermissionDefinition {
  readonly code: string;
  readonly module: string;
  readonly resource: string;
  readonly verb: string;
  readonly description: string;
}

export interface SaveUser {
  readonly userName: string;
  /** Optional: the user gives it at their first sign-in. */
  readonly email: string | null;
  /** Optional: the user name stands in until they give their own. */
  readonly displayName: string | null;
  readonly mobileNumber: string | null;
  /** A starting password for a new user, changed at their first sign-in. */
  readonly password: string | null;
  readonly roleIds: readonly string[];
  readonly isActive: boolean;
  /** The branches they may work in, at least one; null leaves them as they are. */
  readonly branchIds: readonly string[] | null;
}

export interface SaveRole {
  readonly name: string;
  readonly description: string | null;
  readonly permissionCodes: readonly string[];
  /** Null shows every menu the permissions reach. */
  readonly menuCodes: readonly string[] | null;
}

const USERS = '/platform/users';
const ROLES = '/platform/roles';

export const listUsers = (): Promise<readonly UserSummary[]> =>
  request<readonly UserSummary[]>(USERS);

export const createUser = (body: SaveUser): Promise<UserSummary> =>
  request<UserSummary>(USERS, { method: 'POST', body });

export const updateUser = (id: string, body: SaveUser): Promise<UserSummary> =>
  request<UserSummary>(`${USERS}/${id}`, { method: 'PUT', body });

/** Removes every second factor a user has, for one who lost their phone. */
export const resetMfa = (id: string): Promise<{ readonly removed: number }> =>
  request(`/platform/users/${id}/reset-mfa`, { method: 'POST', body: {} });

export const resetPassword = (id: string, password: string): Promise<void> =>
  request<void>(`${USERS}/${id}/reset-password`, { method: 'POST', body: { password } });

export const listRoles = (): Promise<readonly RoleSummary[]> =>
  request<readonly RoleSummary[]>(ROLES);

export const listPermissions = (): Promise<readonly PermissionDefinition[]> =>
  request<readonly PermissionDefinition[]>(`${ROLES}/permissions`);

export const createRole = (body: SaveRole): Promise<RoleSummary> =>
  request<RoleSummary>(ROLES, { method: 'POST', body });

export const updateRole = (id: string, body: SaveRole): Promise<RoleSummary> =>
  request<RoleSummary>(`${ROLES}/${id}`, { method: 'PUT', body });

export const deleteRole = (id: string): Promise<void> =>
  request<void>(`${ROLES}/${id}`, { method: 'DELETE' });
