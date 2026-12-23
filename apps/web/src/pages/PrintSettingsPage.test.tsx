import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { request } from '@/lib/api';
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

beforeEach(() => {
  vi.mocked(request).mockImplementation((path: string) =>
    Promise.resolve(path.startsWith('/settings') ? { value: null } : []),
  );
});

afterEach(() => vi.mocked(request).mockReset());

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

  const [, options] = vi
    .mocked(request)
    .mock.calls.find(([, sent]) => sent?.method === 'PUT')!;
  const { profiles } = JSON.parse((options?.body as { value: string }).value) as {
    profiles: Record<string, { first: { copies: number } }>;
  };

  expect(profiles['posBill.tax']?.first.copies).toBe(1);
  expect(profiles['salesInvoice.tax']?.first.copies).toBe(2);
});
