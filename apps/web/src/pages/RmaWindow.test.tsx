import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { fileOf } from '@/test/files';
import { renderPage } from '@/test/renderPage';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';

/*
  The window a return is kept in: what was refused said at its foot, where the button
  pressed is, two buttons of two names for two things, and no column for what none of
  its goods have.
*/

const { state } = vi.hoisted(() => ({
  state: {
    status: 3,
    batched: false,
    refuse: null as string | null,
    photos: [] as object[],
  },
}));

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  const summary = (): object => ({
    id: 'r1',
    number: 'RMA/1',
    date: '2026-12-23',
    direction: 1,
    partyLedgerId: 'cu1',
    partyName: 'Gulf Trading LLC',
    invoiceReference: null,
    reason: 'Lid does not close',
    quantity: 1,
    status: state.status,
    condition: null,
    outcomeNumber: state.status === 7 ? 'SR/3' : null,
  });

  return {
    ...actual,
    request: vi.fn(async (path: string, options?: { method?: string }) => {
      const clean = path.split('?')[0] ?? path;
      if (options?.method && options.method !== 'GET' && state.refuse) {
        throw new actual.ApiError(409, 'Rma.Refused', state.refuse);
      }
      if (options?.method === 'POST') return undefined;
      if (clean === '/service/rmas') return [summary()];
      if (clean === '/service/rmas/r1') {
        return {
          summary: summary(),
          warehouseId: 'm1',
          warehouseName: 'Main',
          salesInvoiceId: null,
          purchaseInvoiceId: null,
          linkedInvoiceNumber: null,
          narration: null,
          inspectionNotes: null,
          inspectedOn: null,
          replacementDocumentId: null,
          creditNoteId: state.status === 7 ? 'c1' : null,
          debitNoteId: null,
          lines: [
            {
              productId: 'p1',
              productCode: 'P-0001',
              productName: 'A4 copier paper',
              stockUnitCode: 'BOX',
              quantity: 1,
              reason: null,
              serialNumber: null,
              tracksBatches: state.batched,
              batchId: state.batched ? 'b1' : null,
              batchNumber: state.batched ? 'LOT-9' : null,
            },
          ],
          photos: state.photos,
          history: [
            { at: '2026-12-23T08:00:00Z', status: 1, userName: 'admin', note: null },
          ],
        };
      }
      if (clean.startsWith('/service/rmas/r1/photos/')) {
        return { content: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' };
      }
      const fixture = fixtureFor(path);
      if (fixture === undefined) {
        throw new actual.ApiError(404, 'Test.NoFixture', `No fixture for ${path}`);
      }
      return clean === '/inventory/products'
        ? (fixture as object[]).map((product) => ({
            ...product,
            tracksBatches: state.batched,
          }))
        : fixture;
    }),
  };
});

vi.mock('@/lib/grid', () => ({
  fetchGridLayout: vi.fn(async () => null),
  saveGridLayout: vi.fn(async () => undefined),
  resetGridLayout: vi.fn(async () => undefined),
}));

const { RmasPage } = await import('./RmaPage');

const openTheReturn = async (): Promise<HTMLElement> => {
  renderPage(<RmasPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'RMA/1' }));
  const window = await screen.findByRole('dialog');
  await within(window).findByText('History');
  return window;
};

const headings = (within_: HTMLElement): (string | null)[] =>
  within(within_)
    .getAllByRole('columnheader')
    .map((heading) => heading.textContent);

describe('the window of a return', () => {
  beforeEach(() => {
    setMatchingMedia('(min-width: 640px)');
    state.status = 3;
    state.batched = false;
    state.refuse = null;
    state.photos = [];
  });

  it('takes no photo larger than the firm allows, and says so until one is', async () => {
    const window = await openTheReturn();
    const photo = within(window).getByLabelText('Add photo');

    await userEvent.upload(photo, fileOf('lid.jpg', 25, 'image/jpeg'));
    expect((await within(window).findByRole('alert')).textContent).toBe(
      'lid.jpg is 25 MB. The largest file allowed here is 20 MB.',
    );

    await userEvent.upload(photo, fileOf('lid.jpg', 2, 'image/jpeg'));
    expect(within(window).queryByRole('alert')).toBeNull();
  });

  it('says why a photo could not be taken off', async () => {
    state.photos = [
      { id: 'ph1', caption: 'The lid', addedAtUtc: '2026-12-23T08:00:00Z' },
    ];
    state.refuse = 'Your role does not allow this.';
    const window = await openTheReturn();

    await userEvent.click(within(window).getByRole('button', { name: 'Remove' }));
    expect((await within(window).findByRole('alert')).textContent).toBe(
      'Your role does not allow this.',
    );
  });

  it('says at its foot why a step was refused', async () => {
    state.refuse = 'The goods are already back in stock.';
    const window = await openTheReturn();

    await userEvent.click(within(window).getByRole('button', { name: 'Repaired' }));

    const refusal = await within(window).findByRole('alert');
    expect(refusal.textContent).toBe('The goods are already back in stock.');
    expect(refusal.closest('.form-actions')).not.toBeNull();
  });

  it('tells closing the return from closing the window', async () => {
    state.status = 7;
    const window = await openTheReturn();
    const foot = window.querySelector('.form-actions') as HTMLElement;

    expect(
      within(foot)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Close return', 'Close']);
  });

  it('has only the columns its goods fill', async () => {
    const window = await openTheReturn();

    expect(headings(window)).toEqual(['Product', 'Quantity']);
  });

  it('names the batch where the goods have one', async () => {
    state.batched = true;
    const window = await openTheReturn();

    expect(headings(window)).toEqual(['Product', 'Quantity', 'Batch']);
    expect(within(window).getByText('LOT-9')).toBeTruthy();
  });

  it.each([
    [false, ['Product', 'Quantity', 'Serial / IMEI', 'What is wrong', '']],
    [true, ['Product', 'Batch', 'Quantity', 'Serial / IMEI', 'What is wrong', '']],
  ])(
    'asks a new one for a batch only of a product kept in them (%s)',
    async (kept, columns) => {
      state.batched = kept;
      renderPage(<RmasPage />);
      await userEvent.click(await screen.findByRole('button', { name: /New return/ }));
      const window = await screen.findByRole('dialog');

      const product = await within(window).findByRole('combobox', { name: 'Product' });
      await userEvent.click(product);
      await userEvent.click(
        await screen.findByRole('option', { name: /A4 copier paper/ }),
      );

      await waitFor(() => expect(headings(window)).toEqual(columns));
    },
  );
});
