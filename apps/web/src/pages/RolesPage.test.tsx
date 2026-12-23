import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesPage } from '@/pages/RolesPage';
import { renderPage } from '@/test/renderPage';
import type { PermissionDefinition, RoleSummary, SaveRole } from '@/lib/users';

/*
  The role editor: every tick in it does something, says what in the reader's own
  language, and is only for somebody who may change the role.
*/

const updateRole = vi.fn<(id: string, body: SaveRole) => Promise<RoleSummary>>();
const deleteRole = vi.fn<(id: string) => Promise<void>>();

const role = (over: Partial<RoleSummary>): RoleSummary => ({
  roleId: 'r1',
  name: 'Counter',
  description: '',
  isSystemRole: false,
  grantsAllPermissions: false,
  permissionCodes: ['sales:invoice:view', 'sales:loyalty:view'],
  restrictsMenu: false,
  menuCodes: [],
  userCount: 0,
  isAssignable: true,
  ...over,
});

let roles: RoleSummary[] = [];

const right = (code: string, description: string): PermissionDefinition => {
  const [module = '', resource = '', verb = ''] = code.split(':');
  return { code, module, resource, verb, description };
};

vi.mock('@/lib/users', async () => ({
  ...(await vi.importActual<typeof import('@/lib/users')>('@/lib/users')),
  listRoles: vi.fn(async () => roles),
  listPermissions: vi.fn(async () => [
    right('sales:invoice:view', 'View Sales invoices'),
    right('sales:invoice:create', 'Create Sales invoices'),
    right('sales:return:view', 'View Sales returns'),
    right('sales:return:create', 'Create Sales returns'),
    right('accounting:additional-ledger:create', 'Create Additional charges'),
    right('fleet:van:view', 'The vans'),
  ]),
  updateRole: (id: string, body: SaveRole) => updateRole(id, body),
  deleteRole: (id: string) => deleteRole(id),
}));

vi.mock('@/lib/menu', async () => ({
  ...(await vi.importActual<typeof import('@/lib/menu')>('@/lib/menu')),
  fetchMenuAdmin: vi.fn(async () => ({ items: [] })),
}));

const tick = (name: string): HTMLInputElement =>
  screen.getByRole<HTMLInputElement>('checkbox', { name });

async function open(rights: readonly string[] = ['*'], name = 'Counter'): Promise<void> {
  renderPage(<RolesPage />, '/', rights);
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: new RegExp(name) }));
  await screen.findByRole('checkbox', { name: 'Sales invoices — View' });
}

beforeEach(() => {
  roles = [role({})];
  updateRole
    .mockReset()
    .mockImplementation(async (id, body) => role({ roleId: id, name: body.name }));
  deleteRole.mockReset().mockResolvedValue(undefined);
});

describe('what a role may do', () => {
  it('names each right in words, an added one in the words it was added with', async () => {
    await open();

    const table = screen.getByRole('table');
    const labels = within(table)
      .getAllByRole('row')
      .map((row) => row.querySelector('td')?.textContent ?? '');

    expect(labels).toContain('Sales returns');
    expect(labels).toContain('Additional ledgers on documents');
    expect(labels).toContain('The vans');
    // The code behind it is nobody's business who is ticking boxes.
    expect(table.textContent).not.toContain('additional-ledger');
    expect(table.textContent).not.toContain('View Sales');
  });

  it('brings the screen with whatever is done on it', async () => {
    await open();
    expect(tick('Sales returns — View').checked).toBe(false);

    await userEvent.setup().click(tick('Sales returns — Create'));

    expect(tick('Sales returns — View').checked).toBe(true);
  });

  it('keeps a right an earlier version gave that is no longer listed', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(tick('Sales returns — Create'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateRole).toHaveBeenCalled());
    expect([...(updateRole.mock.calls[0]?.[1].permissionCodes ?? [])].sort()).toEqual([
      'sales:invoice:view',
      'sales:loyalty:view',
      'sales:return:create',
      'sales:return:view',
    ]);
  });
});

describe('who may change it', () => {
  it('shows somebody who may only look how it stands, and no way to change it', async () => {
    await open(['platform:role:view']);

    expect(screen.getByText('Your role can view this but not change it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete role' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New role' })).toBeNull();
    expect(tick('Sales returns — Create').matches(':disabled')).toBe(true);
  });

  it('leaves a role that is not below one’s own alone', async () => {
    roles = [role({ isAssignable: false })];
    await open();

    expect(screen.getByText('You can change only roles below your own.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete role' })).toBeNull();
  });

  it('asks before deleting one', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await open();

    await user.click(screen.getByRole('button', { name: 'Delete role' }));
    expect(confirm).toHaveBeenCalledWith('Delete the role Counter?');
    expect(deleteRole).not.toHaveBeenCalled();

    confirm.mockReturnValueOnce(true);
    await user.click(screen.getByRole('button', { name: 'Delete role' }));
    await waitFor(() => expect(deleteRole).toHaveBeenCalledWith('r1'));
    confirm.mockRestore();
  });

  it('asks before saving one that shows no menus', async () => {
    roles = [role({ restrictsMenu: true })];
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    await open();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(confirm.mock.calls[0]?.[0]).toMatch(/No menus are ticked/);
    expect(updateRole).not.toHaveBeenCalled();

    // Every permitted menu is not none of them.
    await user.click(tick('All permitted menus'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateRole.mock.calls[0]?.[1].menuCodes).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });
});
