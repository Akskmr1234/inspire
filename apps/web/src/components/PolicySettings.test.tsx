import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@/i18n';
import { ApiError, request } from '@/lib/api';
import { DEFAULT_POLICIES, type FirmPolicies } from '@/lib/policies';
import { renderPage } from '@/test/renderPage';
import { PolicySettings } from '@/components/PolicySettings';

/*
  The rules are saved together. When they could not be read the card showed the ones every
  firm starts with, and ticking one of them put all the rest back to those: a firm that
  stops sales over the credit limit went back to being warned.
*/

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  request: vi.fn(),
}));

/** The rules as the server holds them. */
let held: FirmPolicies;

const box = (name: string): HTMLInputElement =>
  screen.getByLabelText<HTMLInputElement>(name);

beforeEach(() => {
  held = DEFAULT_POLICIES;
  vi.mocked(request)
    .mockReset()
    .mockImplementation(async (_path, options) => {
      if (options?.method === 'PUT') held = options.body as FirmPolicies;
      return held;
    });
});

describe('the firm’s rules', () => {
  it('cannot be changed until they have been read', async () => {
    vi.mocked(request).mockRejectedValueOnce(
      new ApiError(0, 'Http.Unreachable', 'Could not reach the server.'),
    );
    held = { ...DEFAULT_POLICIES, transfersRequireApproval: true };
    renderPage(<PolicySettings />);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not reach the server.',
    );
    expect(box('Transfers need approval').disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(box('Transfers need approval').disabled).toBe(false));
    expect(box('Transfers need approval').checked).toBe(true);
  });

  it('are changed one at a time, leaving what somebody else has changed since', async () => {
    renderPage(<PolicySettings />);
    await waitFor(() => expect(box('Batch management').disabled).toBe(false));

    held = { ...held, editsRequireApproval: true };
    fireEvent.click(box('Batch management'));

    await waitFor(() => expect(held.batchManagement).toBe(false));
    expect(held.editsRequireApproval).toBe(true);
    // And the card shows both, as they are now kept.
    await waitFor(() => expect(box('Batch management').disabled).toBe(false));
    expect(box('Batch management').checked).toBe(false);
    expect(document.querySelectorAll('input:checked').length).toBeGreaterThan(0);
  });
});
