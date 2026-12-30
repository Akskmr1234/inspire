import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { fileOf } from '@/test/files';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { renderPage } from '@/test/renderPage';
import { useSettings } from '@/stores/settings';

/*
  A new customer is added first, and how their documents print and their photograph
  after. Where only one of those was refused the window stayed open on a customer who was
  already there, and pressing Save once more added them a second time.
*/

interface CustomerPrint {
  readonly template: string;
  readonly copies: number | null;
  readonly preview: boolean | null;
}

const { sent, refuse, server } = vi.hoisted(() => ({
  sent: [] as { path: string; method: string; body?: unknown }[],
  refuse: { print: false, customer: false, readingPrint: false },
  server: { customerPrint: {} as Record<string, unknown> },
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();

  return {
    ...actual,
    request: async (path: string, options?: { method?: string; body?: unknown }) => {
      const method = options?.method ?? 'GET';
      if (method !== 'GET') sent.push({ path, method, body: options?.body });
      if (method === 'POST' && path === '/sales/customers') {
        if (refuse.customer) {
          throw new actual.ApiError(409, 'Customer.CodeTaken', 'That code is taken.');
        }
        return { customerId: 'c9' };
      }
      if (method === 'PUT' && path === '/settings/printing' && refuse.print) {
        throw new actual.ApiError(403, 'Forbidden', 'Your role does not allow this.');
      }
      if (path === '/settings/printing') {
        if (refuse.readingPrint) {
          throw new actual.ApiError(0, 'Http.Unreachable', 'Could not reach the server.');
        }
        return { value: JSON.stringify({ customerPrint: server.customerPrint }) };
      }
      if (method === 'GET' && path.startsWith('/sales/customers?')) {
        return fixtureFor('/sales/customers');
      }
      return [];
    },
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { CustomersPage } = await import('@/pages/CustomersPage');

const added = (): number =>
  sent.filter(({ path, method }) => method === 'POST' && path === '/sales/customers')
    .length;

/** Opens the window for a new customer and fills in what it cannot do without. */
async function typeOne(
  user: ReturnType<typeof userEvent.setup>,
  rights: readonly string[] = ['*'],
): Promise<HTMLElement> {
  renderPage(<CustomersPage />, '/sales/customers', rights);
  await user.click(await screen.findByRole('button', { name: 'New customer' }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(/^Code/), 'C900');
  await user.type(within(dialog).getByLabelText(/^Name(?! \(Arabic)/), 'Lulu Stores');
  return dialog;
}

async function add(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
): Promise<void> {
  await user.click(within(dialog).getByRole('button', { name: 'Add' }));
  await user.click(await screen.findByRole('button', { name: 'Yes' }));
}

beforeEach(() => {
  setMatchingMedia();
  sent.length = 0;
  refuse.print = false;
  refuse.customer = false;
  refuse.readingPrint = false;
  server.customerPrint = {};
  useSettings.setState({ sync: 'local' });
});

afterEach(() => {
  useSettings.setState({ sync: 'local' });
  useSettings.getState().reset();
});

describe('a new customer', () => {
  it('has no photo larger than the firm allows', async () => {
    const user = userEvent.setup();
    const dialog = await typeOne(user);

    const photo = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
    await user.upload(photo, fileOf('owner.jpg', 20.5, 'image/jpeg'));

    expect(
      within(dialog).getByText(
        'owner.jpg is 20.5 MB. The largest file allowed here is 20 MB.',
      ),
    ).toBeTruthy();
    expect(dialog.querySelector('img')).toBeNull();
  });

  it('is added once, though how their documents print was refused', async () => {
    const user = userEvent.setup();
    refuse.print = true;
    const dialog = await typeOne(user);
    await user.type(within(dialog).getByLabelText('Copies'), '2');
    await add(user, dialog);

    // Told over the list they are now in, with no window left to save them from again.
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The customer is saved, but not their photo or print settings: Your role does not allow this.',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(added()).toBe(1);
  });

  it('stays in the window where it is the customer that was refused', async () => {
    const user = userEvent.setup();
    refuse.customer = true;
    const dialog = await typeOne(user);
    await add(user, dialog);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'That code is taken.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('is not asked how to print by whoever may not change print settings', async () => {
    const user = userEvent.setup();
    const dialog = await typeOne(user, [
      'sales:customer:view',
      'sales:customer:create',
      'sales:customer:edit',
      'platform:setting:edit',
    ]);

    expect(within(dialog).getByLabelText('Copies').matches(':disabled')).toBe(true);
    await add(user, dialog);
    await waitFor(() => expect(added()).toBe(1));
    expect(sent.some(({ path }) => path === '/settings/printing')).toBe(false);
  });
});

/** Opens the window of the customer on the list. */
async function openTheirs(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  renderPage(<CustomersPage />, '/sales/customers');
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  return screen.findByRole('dialog');
}

async function save(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
): Promise<void> {
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await user.click(await screen.findByRole('button', { name: 'Yes' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

/** How each customer's documents print, as last saved. */
const savedPrint = (): Record<string, CustomerPrint> | null => {
  const last = sent.findLast(({ path }) => path === '/settings/printing');
  if (!last) return null;
  const { value } = last.body as { value: string };
  return (JSON.parse(value) as { customerPrint: Record<string, CustomerPrint> })
    .customerPrint;
};

describe('how an existing customer’s documents print', () => {
  const theirs: CustomerPrint = { template: 'compact-a5', copies: 2, preview: false };
  const another: CustomerPrint = { template: '', copies: 4, preview: null };

  it('is changed for them alone, and only where it was changed', async () => {
    const user = userEvent.setup();
    server.customerPrint = { cu1: theirs };
    const dialog = await openTheirs(user);
    const copies = within(dialog).getByLabelText<HTMLInputElement>('Copies');
    await waitFor(() => expect(copies.value).toBe('2'));

    // Somebody else sets another customer's while the window is open.
    server.customerPrint = { cu1: theirs, cu2: another };
    await user.clear(copies);
    await user.type(copies, '3');
    await save(user, dialog);

    expect(savedPrint()).toEqual({ cu1: { ...theirs, copies: 3 }, cu2: another });
  });

  it('is left as it is by a change to anything else', async () => {
    const user = userEvent.setup();
    server.customerPrint = { cu1: theirs };
    const dialog = await openTheirs(user);
    await user.type(within(dialog).getByLabelText(/^Name(?! \(Arabic)/), ' LLC');
    await save(user, dialog);

    expect(savedPrint()).toBeNull();
  });

  it('cannot be chosen while the print settings are unread', async () => {
    const user = userEvent.setup();
    refuse.readingPrint = true;
    const dialog = await openTheirs(user);

    expect(within(dialog).getByRole('alert').textContent).toContain(
      'Could not reach the server.',
    );
    expect(within(dialog).getByLabelText('Copies').matches(':disabled')).toBe(true);

    refuse.readingPrint = false;
    server.customerPrint = { cu1: theirs };
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText<HTMLInputElement>('Copies').value).toBe('2'),
    );
  });
});
