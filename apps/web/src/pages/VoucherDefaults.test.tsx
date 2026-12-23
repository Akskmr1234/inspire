import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fixtureFor } from '@/test/fixtures';
import { renderPage } from '@/test/renderPage';
import { setMatchingMedia } from '@/test/setup';
import type { LedgerSummary } from '@/lib/ledgers';
import type { OnlinePaymentType } from '@/stores/settings';

/*
  Settings › Accounts names the firm's usual cash and bank account, the account a payment
  debits and the one a receipt credits. A payment took the first cash account there was,
  and the other two were kept and never read.
*/

const money = (ledgerId: string, name: string, kind: number): LedgerSummary =>
  ({
    ledgerId,
    code: ledgerId,
    name,
    kind,
    groupCode: '1110',
    groupName: 'Cash and Bank',
    nature: 1,
    currency: 'AED',
    isBillWise: false,
  }) as LedgerSummary;

vi.mock('@/lib/api', async () => ({
  ...(await vi.importActual<typeof import('@/lib/api')>('@/lib/api')),
  request: vi.fn(async (path: string) => {
    const known = fixtureFor(path);
    return path.startsWith('/accounting/ledgers')
      ? [
          ...(known as readonly LedgerSummary[]),
          money('till', 'Shop till', 2),
          money('b1', 'First bank', 3),
          money('b2', 'Second bank', 3),
          money('b3', 'Wallet bank', 3),
        ]
      : (known ?? []);
  }),
}));

const { PaymentEntryPage, ReceiptEntryPage } = await import('./VoucherEntryPage');
const { useSettings } = await import('@/stores/settings');

const NONE = {
  defaultCashLedgerId: '',
  defaultBankLedgerId: '',
  defaultDebitAccountId: '',
  defaultCreditAccountId: '',
  onlinePaymentTypes: [] as readonly OnlinePaymentType[],
};

afterEach(() => useSettings.setState(NONE));

const shown = (name: RegExp): string =>
  (screen.getAllByRole('combobox', { name })[0] as HTMLInputElement).value;

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  box: RegExp,
  option: RegExp,
): Promise<void> {
  await user.click(screen.getAllByRole('combobox', { name: box })[0]!);
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('a new payment or receipt', () => {
  it('goes through the firm’s own cash, bank and online accounts', async () => {
    setMatchingMedia();
    useSettings.setState({
      defaultCashLedgerId: 'till',
      defaultBankLedgerId: 'b2',
      onlinePaymentTypes: [
        { id: 'o1', name: 'PhonePe', ledgerId: 'b3', active: true },
        { id: 'o2', name: 'GPay', ledgerId: '', active: true },
      ],
    });
    const user = userEvent.setup();
    renderPage(<PaymentEntryPage />);

    await waitFor(() => expect(shown(/paid from/i)).toContain('Shop till'));
    await choose(user, /payment mode/i, /Online/);
    await waitFor(() => expect(shown(/paid from/i)).toContain('Second bank'));
    await choose(user, /online|method/i, /PhonePe/);
    await waitFor(() => expect(shown(/paid from/i)).toContain('Wallet bank'));
    await choose(user, /online|method/i, /GPay/);
    await waitFor(() => expect(shown(/paid from/i)).toContain('Second bank'));
  });

  it('names the online method by itself where the firm has only one', async () => {
    setMatchingMedia();
    useSettings.setState({
      onlinePaymentTypes: [
        { id: 'o1', name: 'PhonePe', ledgerId: 'b3', active: true },
        { id: 'o2', name: 'GPay', ledgerId: 'b2', active: false },
      ],
    });
    const user = userEvent.setup();
    renderPage(<ReceiptEntryPage />);

    await waitFor(() => expect(shown(/received into/i)).not.toBe(''));
    await choose(user, /payment mode/i, /Online/);
    await waitFor(() => expect(shown(/^method$/i)).toBe('PhonePe'));
    await waitFor(() => expect(shown(/received into/i)).toContain('Wallet bank'));
  });

  it('starts on the account the firm mostly pays, or receives from', async () => {
    setMatchingMedia();
    useSettings.setState({ defaultDebitAccountId: 'l4', defaultCreditAccountId: 'l2' });

    const { unmount } = renderPage(<PaymentEntryPage />);
    await waitFor(() => expect(shown(/^(ledger|account)$/i)).toContain('Noor Agencies'));
    unmount();

    renderPage(<ReceiptEntryPage />);
    await waitFor(() => expect(shown(/^(ledger|account)$/i)).toContain('Sales revenue'));
  });

  it('starts empty where that account is no longer offered', async () => {
    setMatchingMedia();
    // Withdrawn since, or cash, which a payment does not debit.
    for (const gone of ['l99', 'l1']) {
      useSettings.setState({ defaultDebitAccountId: gone });
      const { unmount } = renderPage(<PaymentEntryPage />);
      await waitFor(() => expect(shown(/received|paid from/i)).not.toBe(''));
      expect(shown(/^(ledger|account)$/i)).toBe('');
      unmount();
    }
  });
});
