import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderPage } from '@/test/renderPage';
import type { CopyMastersResult, FirmSummary } from '@/lib/firms';

/*
  A new firm copying the masters chosen from another: what a master needs comes with it,
  the copy follows the firm being made, and a copy that fails is said so - the firm made.
*/

const MAIN: FirmSummary = {
  firmId: 'f-main',
  code: 'MAIN',
  name: 'Main firm',
  nameArabic: null,
  baseCurrency: 'QAR',
  taxRegistrationNumber: null,
  isActive: true,
  userCount: 3,
  branches: [],
};

const MADE: FirmSummary = {
  ...MAIN,
  firmId: 'f-new',
  code: 'NEW',
  name: 'New firm',
  userCount: 1,
};

const COPIED: CopyMastersResult = {
  fromFirmId: 'f-main',
  toFirmId: 'f-new',
  masters: ['units', 'categories', 'brands', 'taxRates', 'products'],
  records: [
    { records: 'units', copied: 2, alreadyThere: 0, skipped: 0 },
    { records: 'taxRates', copied: 0, alreadyThere: 2, skipped: 0 },
    { records: 'products', copied: 3, alreadyThere: 0, skipped: 0 },
    { records: 'barcodes', copied: 1, alreadyThere: 0, skipped: 2 },
  ],
};

let copyFails = false;

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');

  return {
    ...actual,
    currentFirmId: () => 'f-main',
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      if (path === '/platform/firms' && options?.method === 'POST') return MADE;
      if (path === '/platform/firms') return [MAIN];
      if (path === '/platform/firms/f-new/copy-masters') {
        if (copyFails)
          throw new actual.ApiError(500, 'Server.Error', 'The database went away.');
        return COPIED;
      }
      throw new Error(`Unexpected request to ${path}`);
    }),
  };
});

const { FirmSettings } = await import('./FirmSettings');
const { request } = await import('@/lib/api');

beforeEach(() => {
  copyFails = false;
  vi.mocked(request).mockClear();
});

async function addFirmCopyingProducts(): Promise<void> {
  const user = userEvent.setup();
  renderPage(<FirmSettings />);

  await user.click(await screen.findByRole('button', { name: /Add firm/ }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(/^Code/), 'NEW');
  await user.type(within(dialog).getAllByLabelText(/^Name/)[0]!, 'New firm');

  await user.click(
    within(dialog).getByRole('combobox', { name: 'Copy master data from' }),
  );
  await user.click(screen.getByRole('option', { name: 'MAIN · Main firm' }));

  // Nothing ticked yet: the firm cannot be saved copying nothing.
  expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveProperty(
    'disabled',
    true,
  );

  await user.click(within(dialog).getByLabelText('Products'));

  // What products need is ticked with them, and cannot be left out.
  const units = within(dialog).getByLabelText('Units') as HTMLInputElement;
  expect(units.checked).toBe(true);
  expect(units.disabled).toBe(true);
  expect(within(dialog).getAllByText('Comes with Products').length).toBe(4);
  expect((within(dialog).getByLabelText('Customers') as HTMLInputElement).checked).toBe(
    false,
  );

  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
}

describe('adding a firm', () => {
  it('copies the masters chosen, with what they need, into the firm once it is made', async () => {
    await addFirmCopyingProducts();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const calls = vi.mocked(request).mock.calls;
    const made = calls.findIndex(
      ([path, options]) => path === '/platform/firms' && options?.method === 'POST',
    );
    const copied = calls.findIndex(
      ([path]) => path === '/platform/firms/f-new/copy-masters',
    );
    expect(made).toBeGreaterThan(-1);
    expect(copied).toBeGreaterThan(made);
    expect(calls[copied]![1]).toMatchObject({
      method: 'POST',
      body: {
        fromFirmId: 'f-main',
        masters: ['units', 'categories', 'brands', 'taxRates', 'products'],
      },
    });

    const notice = await screen.findByText(/Copied into New firm/);
    expect(notice.textContent).toContain('2 Units, 3 Products, 1 Barcodes');
    expect(notice.textContent).toContain('2 barcodes were left off');
  });

  it('says so when the masters could not be copied, the firm having been made', async () => {
    copyFails = true;
    await addFirmCopyingProducts();

    expect(
      await screen.findByText(
        /New firm was added, but its master data could not be copied: The database went away\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Firm New firm added/)).toBeTruthy();
  });
});
