import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { useConfirm } from '@/components/ConfirmPrompt';
import { PageHeading } from '@/components/PageHeading';
import { Spinner } from '@/components/ReportFrame';
import {
  DateField,
  Field,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/Form';
import { SearchSelect, type SelectOption } from '@/components/SearchSelect';
import { QuickAdd } from '@/components/QuickAdd';
import { VoucherView } from '@/components/VoucherView';
import { useIsNarrow } from '@/components/DataGrid';
import { IconClose, IconPlus } from '@/components/icons';
import { useBookCurrency } from '@/lib/bookCurrency';
import { ApiError, request } from '@/lib/api';
import { isHeldForApproval, type EditRequestSummary } from '@/lib/approvals';
import {
  isCashOrBank,
  isParty,
  LedgerKind,
  listLedgers,
  type LedgerSummary,
} from '@/lib/ledgers';
import { moneyAlways as money } from '@/lib/money';
import { isKnownPaymentMode, PAYMENT_MODES } from '@/lib/paymentModes';
import {
  getVoucher,
  isOpenToChange,
  KIND_PATH,
  TYPE_NAME,
  VoucherStatus,
  VoucherType,
  type VoucherDetail,
  type VoucherKind,
  type VoucherSettlement,
} from '@/lib/vouchers';
import { useSettings } from '@/stores/settings';
import { shortcutProps } from '@/lib/shortcuts';
import { ledgerLabel, type PartyDisplay } from '@/lib/partyLabel';
import { today as currentDay } from '@/lib/dates';

interface CreateVoucherResponse {
  readonly voucherId: string;
  readonly number: string;
  readonly status: number;
  readonly totalDebit: number;
}

/**
 * Where a saved voucher sends somebody: the list it now appears on.
 *
 * Landing on the list that holds the document is the confirmation, and the list's New
 * button is the way back to enter another. A correction held for approval says so.
 */
function savedAt(kind: VoucherKind, number: string, held = false): string {
  const params = new URLSearchParams({ saved: number });

  if (held) {
    params.set('held', '1');
  }

  return `${KIND_PATH[kind]}?${params.toString()}`;
}

/** What a save answers: the voucher, or the request a correction is held in. */
type SaveAnswer = CreateVoucherResponse | EditRequestSummary;

/** Where a save lands, by what it answered. */
function landing(kind: VoucherKind, answer: SaveAnswer): string {
  return isHeldForApproval(answer)
    ? savedAt(kind, answer.documentNumber, true)
    : savedAt(kind, answer.number);
}

/**
 * The voucher the route names, when an entry screen is reopened to correct one.
 *
 * Corrections are made on the screen the voucher was entered on, so nobody has to learn
 * a second form; the route's id is what turns the screen from New into Edit.
 */
function useEditing(): {
  readonly voucherId: string | undefined;
  readonly existing: ReturnType<typeof useQuery<VoucherDetail, ApiError>>;
} {
  const { voucherId } = useParams<{ voucherId: string }>();
  const existing = useQuery<VoucherDetail, ApiError>({
    queryKey: ['voucher', voucherId],
    queryFn: () => getVoucher(voucherId ?? ''),
    enabled: voucherId !== undefined,
    // Read fresh each time it is opened: another user may have corrected it since.
    staleTime: 0,
  });

  return { voucherId, existing };
}

/** The page shown while a voucher being corrected loads, or when it cannot be. */
function EditGate({
  title,
  query,
}: {
  readonly title: string;
  readonly query: ReturnType<typeof useQuery<VoucherDetail, ApiError>>;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <section className="page">
      <PageHeading title={title} />
      {query.isError ? (
        <p role="alert" className="alert-error">
          {query.error.detail || query.error.code}
        </p>
      ) : (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <Spinner /> {t('common.loading')}
        </p>
      )}
    </section>
  );
}

/**
 * A voucher that is not to be changed here - cancelled, or an invoice's own entry in the
 * books - opened by its address: shown to be read, with the list behind it.
 */
function ReadVoucher({
  voucher,
  kind,
}: {
  readonly voucher: VoucherDetail;
  readonly kind: VoucherKind;
}): React.JSX.Element {
  const navigate = useNavigate();

  return (
    <section className="page">
      <PageHeading title={voucher.number} />
      <VoucherView
        voucherId={voucher.voucherId}
        onClose={() => void navigate(KIND_PATH[kind])}
      />
    </section>
  );
}

/** Sends a new voucher, or a correction to an existing one. */
function saveVoucher(
  existing: VoucherDetail | null,
  body: Record<string, unknown>,
  reason: string,
): Promise<SaveAnswer> {
  if (existing === null) {
    return request<CreateVoucherResponse>('/accounting/vouchers', {
      method: 'POST',
      body,
    });
  }

  return request<SaveAnswer>(`/accounting/vouchers/${existing.voucherId}`, {
    method: 'PUT',
    body: {
      ...body,
      currencyCode: existing.currency,
      exchangeRate: existing.exchangeRate,
      reason: reason.trim() || null,
    },
  });
}

/** The reason box a correction asks for, with a note when it re-posts. */
function ReasonField({
  existing,
  value,
  onChange,
}: {
  readonly existing: VoucherDetail;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="space-y-2">
      {existing.status === VoucherStatus.posted && (
        <p className="alert-warn text-xs">{t('vouchers.editPostedHint')}</p>
      )}
      <TextField
        label={t('vouchers.editReason')}
        value={value}
        onChange={onChange}
        className="w-full"
      />
    </div>
  );
}

/** Debit is 1 and Credit is 2, matching the API's EntrySide enum. */
const DEBIT = 1;
const CREDIT = 2;

/** Parses a typed amount, treating anything unparseable as zero. */
function parseAmount(raw: string): number {
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * One ledger as a picker row: the code and name - a customer or supplier as General
 * Settings › Display says - with its group underneath.
 */
function ledgerOption(ledger: LedgerSummary, display: PartyDisplay): SelectOption {
  return {
    value: ledger.ledgerId,
    label: ledgerLabel(ledger, display),
    detail: ledger.groupName,
    keywords: ledger.groupCode,
  };
}

/** Loads the chart of accounts once and shares it across the money screens. */
function useLedgers(): ReturnType<typeof useQuery<readonly LedgerSummary[], ApiError>> {
  return useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers'],
    queryFn: () => listLedgers(true),
    // The chart of accounts changes rarely; refetching it on every visit to the
    // entry screen would be wasted work.
    staleTime: 5 * 60 * 1000,
  });
}

/** One line of a journal: a ledger and an amount on one side or the other. */
interface JournalLine {
  readonly key: string;
  ledgerId: string;
  debit: string;
  credit: string;
  narration: string;
}

function emptyJournalLine(): JournalLine {
  return { key: crypto.randomUUID(), ledgerId: '', debit: '', credit: '', narration: '' };
}

/**
 * Where the lines become cards rather than a table. Higher than the grid's own
 * breakpoint: the ledger, two amounts and a narration need a portrait tablet's width
 * before they fit side by side, and on a phone in landscape the table scrolled.
 */
const CARDS_BELOW = '(max-width: 767px)';

/**
 * Journal entry.
 *
 * The same layout as payments and receipts - the date and reference above, a grid of
 * ledgers below, the total under it and one button - with the one difference a journal
 * has: every line can be a debit or a credit, so the grid carries a column for each.
 * Typing an amount in one clears the other, because a line is one or the other and
 * the books hold a side and a positive amount.
 *
 * The running difference is shown as the user types, so a transposed digit is caught
 * at the keyboard rather than by the server after Save. The server still enforces the
 * rule - this is a courtesy, not the guarantee. The voucher's number is issued when it
 * is saved, from the branch's series, and the list it lands on shows it.
 */
export function VoucherEntryPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { voucherId, existing } = useEditing();

  if (voucherId !== undefined && !existing.data) {
    return <EditGate title={t('vouchers.entryTitle')} query={existing} />;
  }

  if (existing.data && !isOpenToChange(existing.data)) {
    return <ReadVoucher voucher={existing.data} kind="journal" />;
  }

  return <JournalForm key={voucherId ?? 'new'} existing={existing.data ?? null} />;
}

/** A voucher's lines as the journal grid holds them. */
function journalLinesOf(voucher: VoucherDetail): readonly JournalLine[] {
  const lines = voucher.lines.map((line) => ({
    key: crypto.randomUUID(),
    ledgerId: line.ledgerId,
    debit: line.side === DEBIT ? String(line.debitAmount) : '',
    credit: line.side === CREDIT ? String(line.creditAmount) : '',
    narration: line.narration ?? '',
  }));

  return lines.length >= 2 ? lines : [...lines, emptyJournalLine()];
}

function JournalForm({
  existing,
}: {
  /** The voucher being corrected, or null for a new one. */
  readonly existing: VoucherDetail | null;
}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const narrow = useIsNarrow(CARDS_BELOW);
  const { round: roundMoney } = useBookCurrency();

  const [type, setType] = useState<number>(existing?.type ?? VoucherType.journal);
  const [date, setDate] = useState(() => existing?.date ?? currentDay());
  const [narration, setNarration] = useState(existing?.narration ?? '');
  const [referenceNumber, setReferenceNumber] = useState(existing?.referenceNumber ?? '');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<readonly JournalLine[]>(() =>
    existing ? journalLinesOf(existing) : [emptyJournalLine(), emptyJournalLine()],
  );

  const ledgers = useLedgers();
  const all = useMemo(() => ledgers.data ?? [], [ledgers.data]);
  const partyDisplay = useSettings((state) => state.partyDisplay);
  const ledgerOptions = useMemo(
    () => all.map((ledger) => ledgerOption(ledger, partyDisplay)),
    [all, partyDisplay],
  );

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;

    for (const line of lines) {
      debit += parseAmount(line.debit);
      credit += parseAmount(line.credit);
    }

    // Rounded to the currency's places before comparing. Summing typed decimals in binary
    // floating point can leave a residue like 1e-13, which would report a
    // perfectly balanced voucher as unbalanced.
    const difference = roundMoney(debit - credit);

    // Three states, not two: an untouched voucher has a difference of zero and is
    // not balanced, and saying "Difference 0.00" about it is neither true nor useful.
    return {
      debit,
      credit,
      difference,
      isEmpty: debit === 0 && credit === 0,
      isBalanced: difference === 0 && debit > 0,
    };
  }, [lines, roundMoney]);

  const entered = lines.filter(
    (line) => parseAmount(line.debit) > 0 || parseAmount(line.credit) > 0,
  );
  const unnamed = entered.some((line) => line.ledgerId === '');
  const canSubmit = totals.isBalanced && entered.length >= 2 && !unnamed;

  const update = (key: string, patch: Partial<JournalLine>): void =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );

  const { ask, prompt } = useConfirm();
  const post = useMutation<SaveAnswer, ApiError>({
    mutationFn: () =>
      saveVoucher(
        existing,
        {
          type,
          date,
          referenceNumber: referenceNumber.trim() || null,
          narration: narration.trim() || null,
          paymentMode: existing?.paymentMode ?? null,
          postImmediately: true,
          lines: entered.map((line) => {
            const debit = parseAmount(line.debit);
            return {
              ledgerId: line.ledgerId,
              side: debit > 0 ? DEBIT : CREDIT,
              amount: debit > 0 ? debit : parseAmount(line.credit),
              narration: line.narration.trim() || null,
            };
          }),
        },
        reason,
      ),
    onSuccess: (answer) => {
      // The trial balance is now stale by definition.
      void queryClient.invalidateQueries({ queryKey: ['trial-balance'] });
      void queryClient.invalidateQueries({ queryKey: ['voucher-report'] });
      void queryClient.invalidateQueries({ queryKey: ['voucher-list'] });
      void queryClient.invalidateQueries({ queryKey: ['voucher'] });

      void navigate(landing('journal', answer));
    },
  });

  const ledgerControl = (line: JournalLine): React.JSX.Element => (
    <QuickAdd kind="ledger" onCreated={(ledgerId) => update(line.key, { ledgerId })}>
      <SearchSelect
        value={line.ledgerId}
        onChange={(ledgerId) => update(line.key, { ledgerId })}
        options={ledgerOptions}
        disabled={ledgers.isPending}
        size="sm"
        label={t('vouchers.ledger')}
        placeholder={ledgers.isPending ? t('common.loading') : t('common.choose')}
      />
    </QuickAdd>
  );

  const amountControl = (
    line: JournalLine,
    side: 'debit' | 'credit',
  ): React.JSX.Element => (
    <AmountInput
      label={side === 'debit' ? t('vouchers.debitAmount') : t('vouchers.creditAmount')}
      value={line[side]}
      onChange={(value) =>
        update(
          line.key,
          side === 'debit' ? { debit: value, credit: '' } : { credit: value, debit: '' },
        )
      }
    />
  );

  const narrationControl = (line: JournalLine): React.JSX.Element => (
    <input
      aria-label={t('vouchers.lineNarration')}
      placeholder={narrow ? t('vouchers.lineNarration') : undefined}
      className="field-input-sm w-full"
      value={line.narration}
      onChange={(e) => update(line.key, { narration: e.target.value })}
    />
  );

  const removeControl = (line: JournalLine): React.JSX.Element => (
    <RemoveButton
      label={t('vouchers.removeLine')}
      disabled={lines.length <= 2}
      onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}
    />
  );

  return (
    <section className="page">
      <PageHeading
        title={
          existing
            ? t('vouchers.editTitle', { number: existing.number })
            : t('vouchers.journalTitle')
        }
      />

      {post.isError && (
        <div role="alert" className="alert-error">
          <p className="font-semibold">{post.error.code}</p>
          <p className="mt-0.5 opacity-90">{post.error.detail}</p>
        </div>
      )}

      <form
        className="card card-body space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) ask(t('common.confirmSave'), () => post.mutate());
        }}
      >
        {prompt}
        {/* As on a payment or a receipt: when and under what reference first, then
            the ledgers, the narration under them and one button. */}
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-2/40 p-4 sm:grid-cols-2 lg:grid-cols-3">
          <DateField
            label={t('vouchers.date')}
            required
            value={date}
            onChange={setDate}
          />
          <TextField
            label={t('vouchers.referenceNo')}
            value={referenceNumber}
            onChange={setReferenceNumber}
          />
          <SelectField
            label={t('vouchers.type')}
            required
            value={type}
            onChange={setType}
            disabled={existing !== null}
            options={
              existing !== null &&
              existing.type !== VoucherType.journal &&
              existing.type !== VoucherType.contra
                ? [
                    {
                      value: existing.type,
                      label: t(`voucherTypes.${TYPE_NAME[existing.type] ?? 'Journal'}`),
                    },
                  ]
                : [
                    { value: VoucherType.journal, label: t('voucherTypes.Journal') },
                    { value: VoucherType.contra, label: t('voucherTypes.Contra') },
                  ]
            }
          />
        </div>

        <LinesFrame
          title={t('vouchers.journalDetails')}
          addLabel={t('vouchers.addLedger')}
          onAdd={() => setLines((current) => [...current, emptyJournalLine()])}
        >
          {narrow ? (
            /*
              A card per line on a phone. Five controls per row do not fit across a
              phone, and scrolled sideways the amount - the one thing being entered -
              started off the screen.
            */
            <div className="space-y-3">
              {lines.map((line, index) => (
                <div
                  key={line.key}
                  className="space-y-2.5 rounded-lg border border-line p-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-ink-muted">
                      #{index + 1}
                    </span>
                    <div className="min-w-0 flex-1">{ledgerControl(line)}</div>
                    {removeControl(line)}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="field-label">{t('reports.debit')}</span>
                      {amountControl(line, 'debit')}
                    </div>
                    <div>
                      <span className="field-label">{t('reports.credit')}</span>
                      {amountControl(line, 'credit')}
                    </div>
                  </div>
                  {narrationControl(line)}
                </div>
              ))}
            </div>
          ) : (
            // Narrower columns below `lg`, so a portrait tablet has the credit and
            // the narration on screen rather than behind a sideways scroll.
            <div className="table-wrap">
              <table className="table min-w-[40rem] lg:min-w-[48rem]">
                <thead>
                  <tr>
                    <th className="w-10 text-start">#</th>
                    <th className="text-start">{t('vouchers.ledger')}</th>
                    <th className="w-28 text-end lg:w-36">{t('reports.debit')}</th>
                    <th className="w-28 text-end lg:w-36">{t('reports.credit')}</th>
                    <th className="text-start">{t('vouchers.lineNarration')}</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={line.key}>
                      <td className="py-2 text-xs text-ink-muted">{index + 1}</td>
                      <td className="min-w-48 py-2 lg:min-w-56">{ledgerControl(line)}</td>
                      <td className="py-2">{amountControl(line, 'debit')}</td>
                      <td className="py-2">{amountControl(line, 'credit')}</td>
                      <td className="min-w-32 py-2 lg:min-w-40">
                        {narrationControl(line)}
                      </td>
                      <td className="px-2 py-2 text-end">{removeControl(line)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>{t('vouchers.total')}</td>
                    <td className="cell-numeric">{money(totals.debit)}</td>
                    <td className="cell-numeric">{money(totals.credit)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {narrow && (
            <dl className="grid grid-cols-2 gap-2 border-t border-line pt-2 text-sm">
              <div>
                <dt className="text-xs text-ink-muted">{t('reports.debit')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {money(totals.debit)}
                </dd>
              </div>
              <div className="text-end">
                <dt className="text-xs text-ink-muted">{t('reports.credit')}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {money(totals.credit)}
                </dd>
              </div>
            </dl>
          )}
        </LinesFrame>

        <TextAreaField
          label={t('vouchers.narration')}
          rows={2}
          value={narration}
          onChange={setNarration}
        />

        {unnamed && <p className="alert-error text-xs">{t('vouchers.ledgerRequired')}</p>}

        {existing && (
          <ReasonField existing={existing} value={reason} onChange={setReason} />
        )}

        <div className="form-actions flex-wrap items-center">
          <BalanceBadge totals={totals} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              ask(
                t('common.confirmClose'),
                () => void navigate(existing ? KIND_PATH.journal : '/'),
              )
            }
          >
            {t('common.cancel')}
          </button>
          <button
            {...shortcutProps('save')}
            type="submit"
            disabled={!canSubmit || post.isPending}
            className="btn-primary"
          >
            {post.isPending && <Spinner />}
            {post.isPending
              ? t('vouchers.posting')
              : existing
                ? t('vouchers.saveChanges')
                : t('vouchers.postJournal')}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Says whether a journal balances, and by how much it does not. */
function BalanceBadge({
  totals,
}: {
  readonly totals: {
    readonly difference: number;
    readonly isEmpty: boolean;
    readonly isBalanced: boolean;
  };
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <span
      className={clsx(
        'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium',
        totals.isEmpty
          ? 'border-line bg-surface-3 text-ink-muted'
          : totals.isBalanced
            ? 'border-emerald-200/70 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-200'
            : 'border-amber-200/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-200',
      )}
    >
      <span
        aria-hidden="true"
        className={clsx(
          'size-2 shrink-0 rounded-full',
          totals.isEmpty
            ? 'bg-ink-subtle'
            : totals.isBalanced
              ? 'bg-emerald-500'
              : 'animate-breathe bg-amber-500',
        )}
      />
      {totals.isEmpty
        ? t('vouchers.nothingEntered')
        : totals.isBalanced
          ? t('vouchers.balanced')
          : t(
              totals.difference > 0
                ? 'vouchers.differenceDebit'
                : 'vouchers.differenceCredit',
              { amount: money(Math.abs(totals.difference)) },
            )}
    </span>
  );
}

/** The bordered block a grid of ledgers sits in, with its heading and Add button. */
function LinesFrame({
  title,
  addLabel,
  onAdd,
  children,
}: {
  readonly title: string;
  readonly addLabel: string;
  readonly onAdd: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <div>
          <span className="text-xs font-bold tracking-wider text-ink uppercase">
            {title}
          </span>
        </div>
        <button
          {...shortcutProps('add-line')}
          type="button"
          onClick={onAdd}
          className="btn-secondary btn-sm flex items-center gap-1"
        >
          <IconPlus className="size-3.5" />
          {addLabel}
        </button>
      </div>
      {children}
    </div>
  );
}

/** An amount box, end-aligned like the column's heading and its total. */
function AmountInput({
  label,
  value,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Where the amount is what something else adds up to, such as the bills ticked. */
  readonly disabled?: boolean;
}): React.JSX.Element {
  return (
    <input
      aria-label={label}
      type="number"
      inputMode="decimal"
      // Not hundredths: the browser would refuse the third decimal of a dinar.
      step="any"
      min="0"
      placeholder={money(0)}
      className="field-input-sm w-full text-end font-mono tabular-nums"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function RemoveButton({
  label,
  disabled,
  onClick,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-md text-ink-subtle transition hover:bg-red-50 hover:text-red-600 active:scale-90 disabled:pointer-events-none disabled:opacity-30 dark:hover:bg-red-500/10 dark:hover:text-red-400"
    >
      <IconClose className="size-3.5" />
    </button>
  );
}

/** Money going out. */
export function PaymentEntryPage(): React.JSX.Element {
  return <MoneyEntry direction="payment" />;
}

/** Money coming in. */
export function ReceiptEntryPage(): React.JSX.Element {
  return <MoneyEntry direction="receipt" />;
}

/**
 * A voucher as the receipt or payment screen holds it, or null when it does not fit
 * that shape - one cash or bank line on the money side and the parties on the other -
 * and has to be corrected as a journal instead.
 */
interface MoneyDraft {
  readonly accountId: string;
  readonly accountNarration: string | null;
  readonly lines: readonly MoneyLine[];
  readonly cheque: ChequeDetails;
}

function moneyDraftOf(
  voucher: VoucherDetail,
  direction: 'payment' | 'receipt',
): MoneyDraft | null {
  const moneySide = direction === 'receipt' ? DEBIT : CREDIT;
  const accounts = voucher.lines.filter((line) => line.side === moneySide);
  const parties = voucher.lines.filter((line) => line.side !== moneySide);
  const account = accounts[0];

  if (accounts.length !== 1 || account === undefined || parties.length === 0) {
    return null;
  }

  // Each bill goes back on the first line against its party, as it was settled.
  const claimed = new Set<string>();
  const settlements = voucher.settlements ?? [];
  const lines = parties.map((line): MoneyLine => {
    const allocations: Record<string, string> = {};

    if (!claimed.has(line.ledgerId)) {
      claimed.add(line.ledgerId);

      for (const settled of settlements.filter((s) => s.ledgerId === line.ledgerId)) {
        allocations[settled.billId] = String(settled.amount);
      }
    }

    return {
      key: crypto.randomUUID(),
      ledgerId: line.ledgerId,
      amount: String(line.side === DEBIT ? line.debitAmount : line.creditAmount),
      narration: line.narration ?? '',
      allocations,
    };
  });

  const cheque = voucher.cheques?.[0];

  return {
    accountId: account.ledgerId,
    accountNarration: account.narration,
    lines,
    cheque: {
      number: cheque?.chequeNumber ?? '',
      accountNumber: cheque?.accountNumber ?? '',
      date: cheque?.instrumentDate ?? '',
      inFavourOf: cheque?.inFavourOf ?? '',
    },
  };
}

/** One ledger being paid or received from. */
interface MoneyLine {
  readonly key: string;
  ledgerId: string;
  amount: string;
  narration: string;
  /** What is set against each of the party's open bills, by bill, as typed. */
  allocations: Readonly<Record<string, string>>;
}

function emptyMoneyLine(): MoneyLine {
  return {
    key: crypto.randomUUID(),
    ledgerId: '',
    amount: '',
    narration: '',
    allocations: {},
  };
}

/** What a line's ticked bills come to. */
function allocated(line: MoneyLine): number {
  return Object.values(line.allocations).reduce(
    (sum, value) => sum + parseAmount(value),
    0,
  );
}

/** One of a party's bills still open. */
interface OpenBill {
  readonly billId: string;
  readonly billNumber: string;
  readonly billDate: string;
  readonly dueDate: string;
  readonly outstandingAmount: number;
  readonly daysOverdue: number;
}

/**
 * The bills a bill-wise party still has open, under the line that pays or receives
 * against them. Where bills may be filled, each can be ticked and given the part of the
 * money that goes to it; the line's amount is then what the ticked bills come to.
 */
function PendingBills({
  ledgerId,
  billType,
  fillable,
  reclaimed = [],
  allocations,
  onChange,
}: {
  readonly ledgerId: string;
  readonly billType: number;
  readonly fillable: boolean;
  /**
   * What the voucher being corrected settled of this party's bills. Given back to the
   * bills here, as the server gives it back on saving, so a bill this voucher paid in
   * full is still there to keep ticked.
   */
  readonly reclaimed?: readonly VoucherSettlement[];
  readonly allocations: Readonly<Record<string, string>>;
  readonly onChange: (allocations: Readonly<Record<string, string>>) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const narrow = useIsNarrow(CARDS_BELOW);
  const bills = useQuery<readonly OpenBill[], ApiError>({
    queryKey: ['open-bills', ledgerId, billType],
    queryFn: () =>
      request<readonly OpenBill[]>(
        `/accounting/vouchers/open-bills?ledgerId=${ledgerId}&type=${billType}&asAt=${currentDay()}`,
      ),
  });

  if (bills.isPending) {
    return <p className="text-xs text-ink-muted">{t('common.loading')}</p>;
  }

  const rows = withReclaimed(bills.data ?? [], reclaimed);

  if (rows.length === 0) {
    return <p className="text-xs text-ink-muted">{t('vouchers.noPendingBills')}</p>;
  }

  const outstanding = rows.reduce((sum, bill) => sum + bill.outstandingAmount, 0);
  const set = (billId: string, value: string | null): void => {
    const next = { ...allocations };
    if (value === null) delete next[billId];
    else next[billId] = value;
    onChange(next);
  };

  const tick = (bill: OpenBill): React.JSX.Element => (
    <input
      type="checkbox"
      aria-label={t('vouchers.settleBill', { number: bill.billNumber })}
      checked={allocations[bill.billId] !== undefined}
      onChange={(event) =>
        set(bill.billId, event.target.checked ? String(bill.outstandingAmount) : null)
      }
    />
  );

  const share = (bill: OpenBill, className: string): React.JSX.Element | null =>
    allocations[bill.billId] === undefined ? null : (
      <input
        inputMode="decimal"
        aria-label={t('vouchers.billAllocated')}
        value={allocations[bill.billId]}
        onChange={(event) => {
          const value = event.target.value.replace(/[^\d.]/g, '');
          set(
            bill.billId,
            parseAmount(value) > bill.outstandingAmount
              ? String(bill.outstandingAmount)
              : value,
          );
        }}
        className={clsx('field-input-sm text-end font-mono tabular-nums', className)}
      />
    );

  const due = (bill: OpenBill): React.JSX.Element => (
    <span className={clsx(bill.daysOverdue > 0 && 'text-red-600 dark:text-red-400')}>
      {bill.dueDate}
      {bill.daysOverdue > 0 ? ` (${bill.daysOverdue}d)` : ''}
    </span>
  );

  const heading = (
    <p className="text-xs font-semibold text-ink-muted">
      {t('vouchers.pendingBills', { count: rows.length, total: money(outstanding) })}
    </p>
  );

  // Six columns do not fit a phone: what a bill is owed, and what goes to it, ended up
  // out of sight past the dates. There each bill is a block with both in view.
  if (narrow) {
    return (
      <div className="space-y-1 rounded-lg border border-line bg-surface-2/40 p-2">
        {heading}
        <ul className="divide-y divide-line/60 text-xs">
          {rows.map((bill) => (
            <li key={bill.billId} className="flex items-start gap-2 py-2">
              {fillable && tick(bill)}
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-mono text-sm">{bill.billNumber}</span>
                  <span className="font-mono text-sm font-semibold tabular-nums">
                    {money(bill.outstandingAmount)}
                  </span>
                </div>
                <p className="flex flex-wrap gap-x-3 text-ink-muted">
                  <span>{bill.billDate}</span>
                  <span>
                    {t('vouchers.billDue')} {due(bill)}
                  </span>
                </p>
                {allocations[bill.billId] !== undefined && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-ink-muted">{t('vouchers.billAllocated')}</span>
                    {share(bill, 'w-32')}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-1 rounded-lg border border-line bg-surface-2/40 p-2">
      {heading}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-ink-muted">
            <tr>
              {fillable && <th className="w-8" />}
              <th className="px-2 py-1 text-start font-semibold">
                {t('vouchers.billNumber')}
              </th>
              <th className="px-2 py-1 text-start font-semibold">
                {t('vouchers.billDate')}
              </th>
              <th className="px-2 py-1 text-start font-semibold">
                {t('vouchers.billDue')}
              </th>
              <th className="px-2 py-1 text-end font-semibold">
                {t('vouchers.billOutstanding')}
              </th>
              {fillable && (
                <th className="px-2 py-1 text-end font-semibold">
                  {t('vouchers.billAllocated')}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((bill) => (
              <tr key={bill.billId} className="border-t border-line/60">
                {fillable && <td className="px-2 py-1">{tick(bill)}</td>}
                <td className="px-2 py-1 font-mono">{bill.billNumber}</td>
                <td className="px-2 py-1 whitespace-nowrap">{bill.billDate}</td>
                <td className="px-2 py-1 whitespace-nowrap">{due(bill)}</td>
                <td className="px-2 py-1 text-end font-mono tabular-nums">
                  {money(bill.outstandingAmount)}
                </td>
                {fillable && (
                  <td className="px-2 py-1 text-end">{share(bill, 'ms-auto w-28')}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The open bills, with what the voucher being corrected settled added back. */
function withReclaimed(
  open: readonly OpenBill[],
  reclaimed: readonly VoucherSettlement[],
): readonly OpenBill[] {
  if (reclaimed.length === 0) {
    return open;
  }

  const back = new Map(reclaimed.map((settled) => [settled.billId, settled]));
  const rows = open.map((bill) => {
    const settled = back.get(bill.billId);
    back.delete(bill.billId);

    return settled
      ? { ...bill, outstandingAmount: bill.outstandingAmount + settled.amount }
      : bill;
  });

  for (const settled of back.values()) {
    rows.push({
      billId: settled.billId,
      billNumber: settled.billNumber,
      billDate: settled.billDate,
      dueDate: settled.dueDate,
      outstandingAmount: settled.outstanding + settled.amount,
      daysOverdue: 0,
    });
  }

  return rows;
}

interface ChequeDetails {
  number: string;
  accountNumber: string;
  date: string;
  inFavourOf: string;
}

interface CardDetails {
  type: string;
  lastDigits: string;
  approval: string;
}

/**
 * Payments and receipts, each on a screen of its own.
 *
 * The cash or bank account the money leaves or arrives in is chosen once, at the top,
 * from the firm's cash and bank ledgers only; the ledgers it is paid to or received
 * from are a grid below, as many as the one payment covers - a cheque for rent and
 * cleaning together is one payment of two lines. The sides are decided by which of
 * the two screens somebody opened, and whether it is a cash or a bank voucher by the
 * account they chose.
 *
 * How the money moved decides what else is asked. A cheque needs its number, the
 * account it is drawn on, its date and who it is made out to, and each ledger line
 * carries it into the cheque register; a card may note its last four digits and the
 * approval code; cash needs nothing more.
 *
 * The voucher's number is issued when it is saved, and the list it lands on shows it.
 */
function MoneyEntry({
  direction,
}: {
  readonly direction: 'payment' | 'receipt';
}): React.JSX.Element {
  const { t } = useTranslation();
  const { voucherId, existing } = useEditing();
  const title =
    direction === 'receipt' ? t('vouchers.receiptTitle') : t('vouchers.paymentTitle');

  if (voucherId !== undefined && !existing.data) {
    return <EditGate title={title} query={existing} />;
  }

  if (existing.data && !isOpenToChange(existing.data)) {
    return <ReadVoucher voucher={existing.data} kind={direction} />;
  }

  const voucher = existing.data ?? null;
  const draft = voucher ? moneyDraftOf(voucher, direction) : null;

  // A voucher that is not one account against its parties is corrected line by line.
  if (voucher && draft === null) {
    return <JournalForm key={voucher.voucherId} existing={voucher} />;
  }

  return (
    <MoneyForm
      key={voucherId ?? 'new'}
      direction={direction}
      existing={voucher}
      draft={draft}
    />
  );
}

function MoneyForm({
  direction,
  existing,
  draft,
}: {
  readonly direction: 'payment' | 'receipt';
  /** The voucher being corrected, or null for a new one. */
  readonly existing: VoucherDetail | null;
  readonly draft: MoneyDraft | null;
}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const narrow = useIsNarrow(CARDS_BELOW);
  const { round: roundMoney } = useBookCurrency();
  const partyDisplay = useSettings((state) => state.partyDisplay);
  const defaultPaymentMode = useSettings((state) => state.defaultPaymentMode);
  const onlinePaymentTypes = useSettings((state) => state.onlinePaymentTypes);
  const defaultCashId = useSettings((state) => state.defaultCashLedgerId);
  const defaultBankId = useSettings((state) => state.defaultBankLedgerId);
  // What this firm mostly pays, or receives from: where a new voucher's first line starts.
  const usualAccountId = useSettings((state) =>
    direction === 'receipt' ? state.defaultCreditAccountId : state.defaultDebitAccountId,
  );
  const billWise = useSettings((state) =>
    direction === 'receipt' ? state.billWiseReceipts : state.billWisePayments,
  );
  const fillBills = useSettings((state) =>
    direction === 'receipt' ? state.fillBillsOnReceipts : state.fillBillsOnPayments,
  );
  // A receipt settles what customers owe; a payment what is owed to suppliers.
  const billType = direction === 'receipt' ? 1 : 2;

  const today = currentDay();
  const [date, setDate] = useState(existing?.date ?? today);
  const [reference, setReference] = useState(existing?.referenceNumber ?? '');
  const [narration, setNarration] = useState(existing?.narration ?? '');
  const [reason, setReason] = useState('');
  const [accountId, setAccountId] = useState(draft?.accountId ?? '');
  // A voucher saved without one keeps none until somebody chooses: opening a bank payment
  // to correct its amount used to save it as paid in cash.
  const [mode, setMode] = useState(
    existing
      ? (existing.paymentMode ?? '')
      : defaultPaymentMode && defaultPaymentMode !== 'Credit'
        ? defaultPaymentMode
        : 'Cash',
  );
  const [cheque, setCheque] = useState<ChequeDetails>(
    draft?.cheque ?? {
      number: '',
      accountNumber: '',
      date: '',
      inFavourOf: '',
    },
  );
  // Paid online: the method (PhonePe, Google Pay...) from the online payment types
  // master. Kept on the money line's narration, like the card details.
  const [onlineMethod, setOnlineMethod] = useState(
    onlineMethodOf(draft?.accountNarration ?? null),
  );
  const [card, setCard] = useState<CardDetails>({
    type: '',
    lastDigits: '',
    approval: '',
  });
  const [lines, setLines] = useState<readonly MoneyLine[]>(
    () => draft?.lines ?? [emptyMoneyLine()],
  );
  const [problem, setProblem] = useState<string | null>(null);

  const ledgers = useLedgers();
  const all = useMemo(() => ledgers.data ?? [], [ledgers.data]);

  const moneyAccounts = useMemo(() => all.filter(isCashOrBank), [all]);
  const account = moneyAccounts.find((ledger) => ledger.ledgerId === accountId);
  const isBank = account?.kind === LedgerKind.bank;

  // Cash for cash, a bank for everything else, until somebody chooses - or the
  // voucher being corrected already says. The firm's own default of the two, or the bank
  // an online method settles into, before the first there is.
  const [accountTouched, setAccountTouched] = useState(draft !== null);
  const wantsBank = mode !== 'Cash';
  const methodBankId =
    mode === 'Online'
      ? onlinePaymentTypes.find((method) => method.name === onlineMethod)?.ledgerId
      : undefined;
  const usualMoneyId = methodBankId || (wantsBank ? defaultBankId : defaultCashId);
  useEffect(() => {
    if (accountTouched || moneyAccounts.length === 0) return;
    const kind = wantsBank ? LedgerKind.bank : LedgerKind.cash;
    const preferred =
      moneyAccounts.find((ledger) => ledger.ledgerId === usualMoneyId) ??
      moneyAccounts.find((ledger) => ledger.kind === kind) ??
      moneyAccounts[0];
    if (preferred && preferred.ledgerId !== accountId) setAccountId(preferred.ledgerId);
  }, [moneyAccounts, wantsBank, usualMoneyId, accountTouched, accountId]);

  const accountOptions = useMemo(
    () =>
      moneyAccounts.map((ledger) => ({
        ...ledgerOption(ledger, partyDisplay),
        detail:
          ledger.kind === LedgerKind.bank
            ? t('vouchers.groupBank')
            : t('vouchers.groupCash'),
      })),
    [moneyAccounts, partyDisplay, t],
  );

  // Parties first, then everything else that is not itself cash or bank.
  const ledgerOptions = useMemo(() => {
    const option = (ledger: LedgerSummary): SelectOption =>
      ledgerOption(ledger, partyDisplay);
    const parties = all.filter(isParty).map(option);
    const others = all
      .filter((ledger) => !isParty(ledger) && !isCashOrBank(ledger))
      .map(option);
    return [...parties, ...others];
  }, [all, partyDisplay]);

  // Once the accounts are read, a new voucher starts on the firm's usual one, where that
  // is still offered and nothing has been chosen yet.
  const [started, setStarted] = useState(existing !== null);
  useEffect(() => {
    if (started || !ledgers.data) return;
    setStarted(true);
    if (!ledgerOptions.some((option) => option.value === usualAccountId)) return;
    setLines((current) =>
      current.map((line, index) =>
        index === 0 && line.ledgerId === ''
          ? { ...line, ledgerId: usualAccountId }
          : line,
      ),
    );
  }, [started, ledgers.data, ledgerOptions, usualAccountId]);

  const modeOptions = useMemo(
    (): readonly SelectOption[] => [
      ...PAYMENT_MODES.filter((option) => option.value !== 'Credit').map((option) => ({
        value: option.value,
        label: t(option.labelKey),
      })),
      // A mode no longer offered (e.g. "Bank transfer") stays on the voucher that has it.
      ...(mode && !isKnownPaymentMode(mode) ? [{ value: mode, label: mode }] : []),
    ],
    [t, mode],
  );

  const methodOptions = useMemo(
    (): readonly SelectOption[] => [
      ...onlinePaymentTypes
        .filter((type) => (type.active || type.name === onlineMethod) && type.name.trim())
        .map((type) => ({ value: type.name, label: type.name })),
    ],
    [onlinePaymentTypes, onlineMethod],
  );

  // With one way to pay online there is nothing to choose: it is that one, as on a sale.
  // A voucher already saved as online without naming one is left as it was.
  const savedOnline = existing?.paymentMode === 'Online';
  useEffect(() => {
    const only = methodOptions.length === 1 ? methodOptions[0] : undefined;

    if (mode === 'Online' && !savedOnline && only && onlineMethod === '')
      setOnlineMethod(only.value);
  }, [mode, savedOnline, methodOptions, onlineMethod]);

  const entered = lines.filter((line) => parseAmount(line.amount) > 0);
  const total = entered.reduce((sum, line) => sum + parseAmount(line.amount), 0);

  const type =
    direction === 'receipt'
      ? isBank
        ? VoucherType.bankReceipt
        : VoucherType.cashReceipt
      : isBank
        ? VoucherType.bankPayment
        : VoucherType.cashPayment;

  const update = (key: string, patch: Partial<MoneyLine>): void =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );

  /** What is wrong with the form, or null when it can be saved. */
  const check = (): string | null => {
    if (!date) return t('vouchers.dateRequired');
    if (!accountId) return t('vouchers.moneyAccountRequired');
    if (entered.length === 0) return t('vouchers.amountRequired');
    if (entered.some((line) => !line.ledgerId)) return t('vouchers.ledgerRequired');
    if (mode === 'Cheque') {
      if (!cheque.number.trim()) return t('vouchers.chequeNumberRequired');
      if (direction === 'payment' && !isBank) return t('vouchers.chequeNeedsBank');
    }
    return null;
  };

  /** The online method, as the money line's narration, when one was chosen. */
  const onlineNote = (): string | null =>
    mode === 'Online' && onlineMethod.trim()
      ? `${ONLINE_NOTE_PREFIX}${onlineMethod.trim()}`
      : null;

  /** The card details, as the money line's narration, when any were given. */
  const cardNote = (): string | null => {
    if (mode !== 'Card') return null;
    const parts = [
      card.type.trim(),
      card.lastDigits.trim() ? `****${card.lastDigits.trim()}` : '',
      card.approval.trim() ? `${t('vouchers.cardApproval')} ${card.approval.trim()}` : '',
    ].filter(Boolean);
    return parts.length > 0 ? `${t('paymentModes.card')}: ${parts.join(' · ')}` : null;
  };

  const { ask, prompt } = useConfirm();
  const post = useMutation<SaveAnswer, ApiError>({
    mutationFn: () => {
      const partySide = direction === 'receipt' ? CREDIT : DEBIT;
      const moneySide = direction === 'receipt' ? DEBIT : CREDIT;
      const chequeDate = cheque.date || date;

      const partyLines = entered.map((line) => {
        const amount = parseAmount(line.amount);
        // Where the bills are offered, what is ticked is all this settles, even if that is
        // nothing. Where they are not, nothing is said, and a corrected voucher goes on
        // settling what it had.
        const settled = offersBills(line)
          ? Object.entries(line.allocations)
              .map(([billId, value]) => ({ billId, amount: parseAmount(value) }))
              .filter((allocation) => allocation.amount > 0)
          : null;
        return {
          ledgerId: line.ledgerId,
          side: partySide,
          amount,
          narration: line.narration.trim() || null,
          // The bills ticked against this line, settled by what was set against each.
          ...(settled !== null
            ? {
                billReferences: settled.map((allocation) => ({
                  kind: 2,
                  amount: allocation.amount,
                  billId: allocation.billId,
                })),
              }
            : {}),
          // Each ledger the cheque pays carries its share into the cheque register,
          // under the cheque's own number.
          ...(mode === 'Cheque'
            ? {
                cheques: [
                  {
                    chequeNumber: cheque.number.trim(),
                    instrumentDate: chequeDate,
                    amount,
                    bankLedgerId: direction === 'payment' ? accountId : null,
                    accountNumber: cheque.accountNumber.trim() || null,
                    inFavourOf: cheque.inFavourOf.trim() || null,
                  },
                ],
              }
            : {}),
        };
      });

      const moneyLine = {
        ledgerId: accountId,
        side: moneySide,
        amount: roundMoney(total),
        // A correction that leaves the card details blank keeps the ones it had.
        narration:
          cardNote() ??
          onlineNote() ??
          (mode === 'Card' ? (draft?.accountNarration ?? null) : null),
      };

      return saveVoucher(
        existing,
        {
          type,
          date,
          referenceNumber: reference.trim() || null,
          narration: narration.trim() || null,
          paymentMode: mode || null,
          postImmediately: true,
          lines:
            direction === 'payment'
              ? [...partyLines, moneyLine]
              : [moneyLine, ...partyLines],
        },
        reason,
      );
    },
    onSuccess: (answer) => {
      void queryClient.invalidateQueries({ queryKey: ['trial-balance'] });
      void queryClient.invalidateQueries({ queryKey: ['voucher-report'] });
      void queryClient.invalidateQueries({ queryKey: ['voucher-list'] });
      void queryClient.invalidateQueries({ queryKey: ['voucher'] });
      void queryClient.invalidateQueries({ queryKey: ['open-bills'] });
      void queryClient.invalidateQueries({ queryKey: ['cheques'] });

      void navigate(landing(direction, answer));
    },
  });

  const ledgerControl = (line: MoneyLine): React.JSX.Element => (
    <QuickAdd
      kind="ledger"
      onCreated={(ledgerId) => update(line.key, { ledgerId, allocations: {} })}
    >
      <SearchSelect
        value={line.ledgerId}
        onChange={(ledgerId) => update(line.key, { ledgerId, allocations: {} })}
        options={ledgerOptions}
        disabled={ledgers.isPending}
        size="sm"
        label={t('vouchers.ledger')}
        placeholder={ledgers.isPending ? t('common.loading') : t('common.choose')}
      />
    </QuickAdd>
  );

  const amountControl = (line: MoneyLine): React.JSX.Element => (
    <AmountInput
      label={t('vouchers.amount')}
      value={line.amount}
      onChange={(amount) => update(line.key, { amount })}
      disabled={offersBills(line) && Object.keys(line.allocations).length > 0}
    />
  );

  /** Whether the line's bills can be ticked: a bill-wise party, and the settings allow it. */
  const offersBills = (line: MoneyLine): boolean =>
    billWise &&
    fillBills &&
    all.some((ledger) => ledger.ledgerId === line.ledgerId && ledger.isBillWise);

  /** The party's open bills, where the party is kept bill-wise and the setting shows them. */
  const billsControl = (line: MoneyLine): React.JSX.Element | null => {
    const party = all.find((ledger) => ledger.ledgerId === line.ledgerId);
    if (!billWise || !party?.isBillWise) return null;
    return (
      <PendingBills
        ledgerId={party.ledgerId}
        billType={billType}
        fillable={fillBills}
        reclaimed={(existing?.settlements ?? []).filter(
          (s) => s.ledgerId === party.ledgerId,
        )}
        allocations={line.allocations}
        onChange={(allocations) => {
          const next = { ...line, allocations };
          const sum = allocated(next);
          update(line.key, {
            allocations,
            ...(Object.keys(allocations).length > 0
              ? { amount: sum > 0 ? String(roundMoney(sum)) : '' }
              : {}),
          });
        }}
      />
    );
  };

  const narrationControl = (line: MoneyLine): React.JSX.Element => (
    <input
      aria-label={t('vouchers.lineNarration')}
      placeholder={narrow ? t('vouchers.lineNarration') : undefined}
      className="field-input-sm w-full"
      value={line.narration}
      onChange={(e) => update(line.key, { narration: e.target.value })}
    />
  );

  const removeControl = (line: MoneyLine): React.JSX.Element => (
    <RemoveButton
      label={t('vouchers.removeLine')}
      disabled={lines.length <= 1}
      onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}
    />
  );

  return (
    <section className="page">
      <PageHeading
        title={
          existing
            ? t('vouchers.editTitle', { number: existing.number })
            : direction === 'receipt'
              ? t('vouchers.receiptTitle')
              : t('vouchers.paymentTitle')
        }
      />

      {post.isError && (
        <div role="alert" className="alert-error">
          <p className="font-semibold">{post.error.code}</p>
          <p className="mt-0.5 opacity-90">{post.error.detail}</p>
        </div>
      )}

      <form
        className="card card-body space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          const wrong = check();
          setProblem(wrong);
          if (wrong === null) ask(t('common.confirmSave'), () => post.mutate());
        }}
      >
        {prompt}
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-2/40 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <DateField
            label={t('vouchers.date')}
            required
            value={date}
            onChange={setDate}
          />
          <TextField
            label={t('vouchers.referenceNo')}
            value={reference}
            onChange={setReference}
          />
          <Field
            label={
              direction === 'payment'
                ? t('vouchers.paidFrom')
                : t('vouchers.receivedInto')
            }
            required
          >
            <SearchSelect
              value={accountId}
              onChange={(value) => {
                setAccountTouched(true);
                setAccountId(value);
              }}
              options={accountOptions}
              disabled={ledgers.isPending}
              label={
                direction === 'payment'
                  ? t('vouchers.paidFrom')
                  : t('vouchers.receivedInto')
              }
              placeholder={ledgers.isPending ? t('common.loading') : t('common.choose')}
            />
          </Field>
          <Field label={t('vouchers.paymentMode')}>
            <SearchSelect
              value={mode}
              onChange={(value) => setMode(value || 'Cash')}
              options={modeOptions}
              label={t('vouchers.paymentMode')}
              placeholder={t('vouchers.paymentModeNone')}
            />
          </Field>
        </div>

        {mode === 'Cheque' && (
          <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-line p-4 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="px-1 text-xs font-bold tracking-wider text-ink uppercase">
              {t('vouchers.chequeDetails')}
            </legend>
            <TextField
              label={t('vouchers.chequeNumber')}
              required
              value={cheque.number}
              onChange={(value) => setCheque({ ...cheque, number: value })}
            />
            <TextField
              label={t('vouchers.chequeAccountNumber')}
              value={cheque.accountNumber}
              onChange={(value) => setCheque({ ...cheque, accountNumber: value })}
            />
            <DateField
              label={t('vouchers.chequeDate')}
              value={cheque.date || date}
              onChange={(value) => setCheque({ ...cheque, date: value })}
            />
            <TextField
              label={t('vouchers.inFavourOf')}
              value={cheque.inFavourOf}
              onChange={(value) => setCheque({ ...cheque, inFavourOf: value })}
            />
          </fieldset>
        )}

        {mode === 'Online' && methodOptions.length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('vouchers.onlineMethod')}>
              <SearchSelect
                value={onlineMethod}
                onChange={(value) => setOnlineMethod(value)}
                options={methodOptions}
                label={t('vouchers.onlineMethod')}
                placeholder={t('common.choose')}
              />
            </Field>
          </div>
        )}

        {mode === 'Card' && (
          <fieldset className="grid grid-cols-1 gap-3 rounded-xl border border-line p-4 sm:grid-cols-3">
            <legend className="px-1 text-xs font-bold tracking-wider text-ink uppercase">
              {t('vouchers.cardDetails')}
            </legend>
            <TextField
              label={t('vouchers.cardType')}
              value={card.type}
              onChange={(value) => setCard({ ...card, type: value })}
              placeholder={t('vouchers.cardTypeHint')}
            />
            <TextField
              label={t('vouchers.cardLastDigits')}
              value={card.lastDigits}
              onChange={(value) =>
                setCard({ ...card, lastDigits: value.replace(/\D/g, '').slice(0, 4) })
              }
            />
            <TextField
              label={t('vouchers.cardApproval')}
              value={card.approval}
              onChange={(value) => setCard({ ...card, approval: value })}
            />
          </fieldset>
        )}

        <LinesFrame
          title={
            direction === 'payment'
              ? t('vouchers.paymentDetails')
              : t('vouchers.receiptDetails')
          }
          addLabel={t('vouchers.addLedger')}
          onAdd={() => setLines((current) => [...current, emptyMoneyLine()])}
        >
          {narrow ? (
            <div className="space-y-3">
              {lines.map((line, index) => (
                <div
                  key={line.key}
                  className="space-y-2.5 rounded-lg border border-line p-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-ink-muted">
                      #{index + 1}
                    </span>
                    <div className="min-w-0 flex-1">{ledgerControl(line)}</div>
                    {removeControl(line)}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {amountControl(line)}
                    {narrationControl(line)}
                  </div>
                  {billsControl(line)}
                </div>
              ))}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table min-w-[40rem]">
                <thead>
                  <tr>
                    <th className="w-10 text-start">#</th>
                    <th className="text-start">{t('vouchers.ledger')}</th>
                    <th className="w-40 text-end">{t('vouchers.amount')}</th>
                    <th className="text-start">{t('vouchers.lineNarration')}</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => {
                    const bills = billsControl(line);
                    return (
                      <Fragment key={line.key}>
                        <tr>
                          <td className="py-2 text-xs text-ink-muted">{index + 1}</td>
                          <td className="min-w-48 py-2 lg:min-w-56">
                            {ledgerControl(line)}
                          </td>
                          <td className="py-2">{amountControl(line)}</td>
                          <td className="min-w-32 py-2 lg:min-w-40">
                            {narrationControl(line)}
                          </td>
                          <td className="px-2 py-2 text-end">{removeControl(line)}</td>
                        </tr>
                        {bills && (
                          <tr>
                            <td />
                            <td colSpan={4} className="pb-3">
                              {bills}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-line pt-2 text-sm">
            <span className="font-semibold text-ink-muted">{t('vouchers.total')}</span>
            <span className="font-mono text-base font-bold text-ink tabular-nums">
              {money(total)}
            </span>
          </div>
        </LinesFrame>

        <TextAreaField
          label={t('vouchers.narration')}
          rows={2}
          value={narration}
          onChange={setNarration}
        />

        {existing && (
          <ReasonField existing={existing} value={reason} onChange={setReason} />
        )}

        {problem && <p className="alert-error text-xs">{problem}</p>}

        <div className="form-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              ask(
                t('common.confirmClose'),
                () => void navigate(existing ? KIND_PATH[direction] : '/'),
              )
            }
          >
            {t('common.cancel')}
          </button>
          <button
            {...shortcutProps('save')}
            type="submit"
            disabled={post.isPending}
            className="btn-primary"
          >
            {post.isPending && <Spinner />}
            {post.isPending
              ? t('vouchers.posting')
              : existing
                ? t('vouchers.saveChanges')
                : direction === 'receipt'
                  ? t('vouchers.postReceipt')
                  : t('vouchers.postPayment')}
          </button>
        </div>
      </form>
    </section>
  );
}

/** How the online method is written on a voucher's money line. */
const ONLINE_NOTE_PREFIX = 'Online: ';

/** The online method a money line's narration names, or blank. */
function onlineMethodOf(narration: string | null): string {
  return narration?.startsWith(ONLINE_NOTE_PREFIX)
    ? narration.slice(ONLINE_NOTE_PREFIX.length).trim()
    : '';
}
