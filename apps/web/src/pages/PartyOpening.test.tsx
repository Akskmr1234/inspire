import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { fixtureFor } from '@/test/fixtures';
import { setMatchingMedia } from '@/test/setup';
import { renderPage } from '@/test/renderPage';
import { SuppliersPage } from '@/pages/SuppliersPage';
import { CustomersPage } from '@/pages/CustomersPage';
import { openingOwed } from '@/lib/ledgers';

/*
  What a party opened with, and the side it is on. A customer who had paid in advance is
  on the credit side, and one whose telephone number is changed must be sent back there.
*/

interface Sent {
  readonly path: string;
  readonly method: string;
  readonly body: Record<string, unknown>;
}

const { sent } = vi.hoisted(() => ({ sent: [] as Sent[] }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();

  return {
    ...actual,
    request: (path: string, options: { method?: string; body?: unknown } = {}) => {
      if (options.method && options.method !== 'GET') {
        sent.push({
          path,
          method: options.method,
          body: options.body as Record<string, unknown>,
        });
        return Promise.resolve({});
      }

      const fixture = fixtureFor(path);
      if (/^\/(sales\/customers|purchase\/suppliers)/.test(path)) {
        const side = path.startsWith('/sales') ? 2 : 1;
        return Promise.resolve(
          (fixture as object[]).map((row) => ({
            ...row,
            openingBalance: 250,
            openingSide: side,
          })),
        );
      }

      return Promise.resolve(fixture);
    },
  };
});

afterEach(() => {
  cleanup();
  sent.length = 0;
});

/** Opens the first party for editing, changes one field and saves. */
async function edit(label: RegExp, value: string): Promise<Record<string, unknown>> {
  fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);
  const dialog = await screen.findByRole('dialog');
  expect(
    (within(dialog).getByLabelText(/^Opening (balance|amount)/) as HTMLInputElement)
      .value,
  ).toBe('250');

  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
  fireEvent.click(within(dialog).getByRole('button', { name: /^Save/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^Yes/ }));

  await waitFor(() => expect(sent.length).toBe(1));
  return sent[0]!.body;
}

describe('what a party opened with', () => {
  it('stays on the side it was on when something else is changed', async () => {
    setMatchingMedia();
    renderPage(<CustomersPage />);

    const body = await edit(/^Phone/, '44001122');
    expect(body['openingBalance']).toBe(250);
    expect(body['openingSide']).toBe(2);
  });

  it('can be corrected on a supplier who is already saved', async () => {
    setMatchingMedia();
    renderPage(<SuppliersPage />);

    const body = await edit(/^Opening (balance|amount)/, '900');
    expect(body['openingBalance']).toBe(900);
    expect(body['openingSide']).toBe(1);
  });

  it('shows below nought on the list where it is on the unusual side', () => {
    expect(openingOwed(250, 1, 1)).toBe(250);
    expect(openingOwed(250, 2, 1)).toBe(-250);
    // A party read before the side was sent is taken to be on the usual one.
    expect(openingOwed(250, undefined, 1)).toBe(250);
  });
});
