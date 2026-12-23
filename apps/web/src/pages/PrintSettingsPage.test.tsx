import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, request } from '@/lib/api';
import { renderPage } from '@/test/renderPage';
import { PrintSettingsPage } from '@/pages/PrintSettingsPage';

/*
  A till prints on a roll and the office on A4. While both were the one row called
  "Sales invoice", setting either set the other.
*/

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  request: vi.fn(),
}));

beforeEach(() => answer(null));

afterEach(() => vi.mocked(request).mockReset());

/** What the server holds from now on. */
const answer = (setup: object | null): void => {
  vi.mocked(request).mockImplementation((path: string) =>
    Promise.resolve(
      path.startsWith('/settings') ? { value: setup && JSON.stringify(setup) } : [],
    ),
  );
};

/** The setup as it was last saved. */
const saved = (): {
  readonly templates: readonly { readonly name: string }[];
  readonly profiles: Record<string, { readonly first: { readonly copies: number } }>;
  readonly customerPrint: Record<string, { readonly copies: number }>;
} => {
  const [, options] = vi
    .mocked(request)
    .mock.calls.findLast(([, sent]) => sent?.method === 'PUT')!;
  return JSON.parse((options?.body as { value: string }).value);
};

const card = async (name: string): Promise<HTMLElement> =>
  (await screen.findByRole('heading', { name })).closest('li')!;

const copies = (within_: HTMLElement): HTMLInputElement =>
  within(within_).getAllByLabelText<HTMLInputElement>('Copies')[0]!;

it('prints a bill at the till like the invoices until it is set for itself', async () => {
  renderPage(<PrintSettingsPage />);

  const invoice = await card('Sales invoice Tax');
  const till = await card('Till bill (POS) Tax');

  fireEvent.change(copies(invoice), { target: { value: '2' } });
  expect(copies(till).value).toBe('2');

  fireEvent.change(copies(till), { target: { value: '1' } });
  expect(copies(invoice).value).toBe('2');

  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(
      vi.mocked(request).mock.calls.some(([, options]) => options?.method === 'PUT'),
    ).toBe(true),
  );

  const { profiles } = saved();
  expect(profiles['posBill.tax']?.first.copies).toBe(1);
  expect(profiles['salesInvoice.tax']?.first.copies).toBe(2);
});

/*
  Not read, the settings a firm starts with stood in for its own, and Save wrote them over
  every layout the firm had designed.
*/
it('says when the settings could not be read, with none in their place to save', async () => {
  vi.mocked(request).mockRejectedValue(
    new ApiError(0, 'Http.Unreachable', 'Could not reach the server.'),
  );
  renderPage(<PrintSettingsPage />);

  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not reach the server.',
  );
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();

  answer({ copyLabels: false });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('button', { name: 'Save' });
  expect(screen.getByLabelText<HTMLInputElement>('Copy labels').checked).toBe(false);
});

it('leaves what somebody else has changed since the page was opened', async () => {
  const job = { template: 'own', printer: '', copies: 4 };
  const theirs = { preview: false, first: job, second: { ...job, enabled: false } };
  renderPage(<PrintSettingsPage />);
  fireEvent.change(copies(await card('Sales invoice Tax')), { target: { value: '3' } });

  answer({
    templates: [{ id: 'own', name: 'Our letterhead' }],
    profiles: { 'purchaseInvoice.tax': theirs },
    customerPrint: { c1: { template: 'own', copies: 2, preview: null } },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Saved.');

  const setup = saved();
  expect(setup.templates.map((template) => template.name)).toEqual(['Our letterhead']);
  expect(setup.customerPrint['c1']?.copies).toBe(2);
  expect(setup.profiles['purchaseInvoice.tax']).toEqual(theirs);
  expect(setup.profiles['salesInvoice.tax']?.first.copies).toBe(3);
});
