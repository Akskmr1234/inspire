import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { IconChevron, IconClose } from '@/components/icons';
import { VoucherLink, VoucherTypeName } from '@/components/VoucherView';
import type { ApiError } from '@/lib/api';
import { money, moneyAlways } from '@/lib/money';
import { fetchLedgerStatement, type LedgerStatementResponse } from '@/lib/ledgers';

export interface ReportTransaction {
  readonly id: string;
  /** The voucher the posting belongs to, which its number opens. */
  readonly voucherId: string;
  readonly date: string;
  readonly voucherNumber: string;
  readonly voucherType?: string | number | undefined;
  readonly referenceNumber?: string | null | undefined;
  readonly particulars?: string | readonly string[] | undefined;
  readonly narration?: string | null | undefined;
  readonly debit?: number | undefined;
  readonly credit?: number | undefined;
  readonly amount?: number | undefined;
  readonly balance?: number | undefined;
}

export interface ReportLedger {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameArabic?: string | undefined;
  readonly currency?: string | undefined;
  /** Numerical values keyed by column key. */
  readonly figures: Record<string, number | undefined>;
  /** Its postings, where the report came with them; read when it is opened otherwise. */
  readonly transactions?: readonly ReportTransaction[] | undefined;
  /** What it stood at before the first posting. */
  readonly openingBalance?: number | undefined;
  /** What it stood at after the last. */
  readonly closingBalance?: number | undefined;
}

export interface ReportGroup {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameArabic?: string | undefined;
  readonly ledgers: readonly ReportLedger[];
  /** Subtotals keyed by column key. Recomputed if omitted. */
  readonly subtotals?: Record<string, number | undefined> | undefined;
}

export interface ReportHead {
  readonly id: string;
  readonly headId: number | string;
  readonly name: string;
  readonly nameArabic?: string | undefined;
  readonly badgeTone?:
    'asset' | 'liability' | 'equity' | 'income' | 'expense' | 'neutral' | undefined;
  readonly groups: readonly ReportGroup[];
  /** Subtotals keyed by column key. Recomputed if omitted. */
  readonly subtotals?: Record<string, number | undefined> | undefined;
}

export interface ReportColumn {
  readonly key: string;
  readonly header: string;
  readonly align?: 'start' | 'center' | 'end' | undefined;
  readonly width?: string | undefined;
  /** Formats zero as blank instead of 0.00 (standard for Dr/Cr accounting ledgers). */
  readonly blankZero?: boolean | undefined;
  /** Custom renderer for cell values at any level. */
  readonly render?: (
    value: number | undefined,
    row: unknown,
    level: 'head' | 'group' | 'ledger' | 'total',
  ) => React.ReactNode;
}

export interface HierarchicalAccountsTableProps {
  readonly heads: readonly ReportHead[];
  readonly columns: readonly ReportColumn[];
  readonly currency?: string | undefined;
  /** The period an account's postings are read for when it is opened. */
  readonly fromDate?: string | undefined;
  readonly toDate?: string | undefined;
  /** Show only the postings that moved cash or bank money: the cash flow statement's. */
  readonly cashOnly?: boolean | undefined;
  readonly emptyMessage?: string | undefined;
  /** Whether trial balance check / isBalanced banner should display. */
  readonly isBalanced?: boolean | undefined;
  /** Custom grand totals overrides (if pre-computed by backend). */
  readonly grandTotals?: Record<string, number | undefined> | undefined;
  /**
   * Controls drawn at the end of a ledger's name, such as Edit and Statement. Their
   * clicks stay theirs: the row's own click, which opens the postings, is not fired.
   */
  readonly ledgerActions?: ((ledgerId: string) => React.ReactNode) | undefined;
  /** How far down it opens: 1 heads, 2 groups, 3 ledgers, 4 their postings. Default: 3. */
  readonly initialExpandLevel?: ExpandLevel | undefined;
  /** Extra summary or note above table. */
  readonly extraHeader?: React.ReactNode | undefined;
  /** Bottom note or card. */
  readonly bottomNote?: React.ReactNode | undefined;
}

/** How far down the tree is open: heads, their groups, the ledgers, or every posting. */
type ExpandLevel = 1 | 2 | 3 | 4;

/** The rows that open: a head shows its groups, a group its ledgers, a ledger its postings. */
const HEAD = 1;
const GROUP = 2;
const LEDGER = 3;

/**
 * Whether a row is an account rather than a figure the statement works out, such as the
 * period's result among the equity: only an account has postings to open.
 */
function isAccount(ledger: ReportLedger): boolean {
  return ledger.transactions !== undefined || /^[0-9a-f-]{36}$/i.test(ledger.id);
}

const DEFAULT_TONE = {
  badge:
    'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700',
  border: 'border-line',
  bg: 'bg-surface-2/40',
};

const TONE_CLASSES: Record<string, { badge: string; border: string; bg: string }> = {
  asset: {
    badge:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700',
    border: 'border-emerald-200 dark:border-emerald-800/40',
    bg: 'bg-emerald-50/50 dark:bg-emerald-950/20',
  },
  liability: {
    badge:
      'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-700',
    border: 'border-amber-200 dark:border-amber-800/40',
    bg: 'bg-amber-50/50 dark:bg-amber-950/20',
  },
  equity: {
    badge:
      'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-300 dark:border-purple-700',
    border: 'border-purple-200 dark:border-purple-800/40',
    bg: 'bg-purple-50/50 dark:bg-purple-950/20',
  },
  income: {
    badge:
      'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-300 dark:border-blue-700',
    border: 'border-blue-200 dark:border-blue-800/40',
    bg: 'bg-blue-50/50 dark:bg-blue-950/20',
  },
  expense: {
    badge:
      'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-700',
    border: 'border-rose-200 dark:border-rose-800/40',
    bg: 'bg-rose-50/50 dark:bg-rose-950/20',
  },
  neutral: DEFAULT_TONE,
};

/**
 * Standard Hierarchical Accounting Report Component.
 * Formats accounts hierarchically:
 * Account Head (L1) → Group (L2) → Ledger / Individual Account (L3) → Transactions / Details (L4).
 * Supports expand/collapse at all levels with subtotals and grand total.
 */
export function HierarchicalAccountsTable({
  heads,
  columns,
  currency = 'AED',
  fromDate,
  toDate,
  cashOnly = false,
  emptyMessage,
  isBalanced,
  grandTotals: customGrandTotals,
  ledgerActions,
  initialExpandLevel = 3,
  extraHeader,
  bottomNote,
}: HierarchicalAccountsTableProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const isArabic = i18n.language.startsWith('ar');

  const [search, setSearch] = useState('');

  /*
    Open or closed is the level, and the rows that were opened or closed by hand since.
    Not a list of the open rows: those were taken from the first set of figures, so
    running the report for another period left every head and group that was new to it
    closed.
  */
  const [level, setLevelTo] = useState<ExpandLevel>(initialExpandLevel);
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());

  const isSearching = search.trim() !== '';

  const isOpen = (depth: number, id: string): boolean =>
    // What a search finds is shown, however far the tree was closed.
    (isSearching && depth < LEDGER) || level > depth !== toggled.has(`${depth}:${id}`);

  const toggle = (depth: number, id: string): void => {
    const key = `${depth}:${id}`;

    setToggled((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };

  const setLevel = (next: ExpandLevel): void => {
    setLevelTo(next);
    setToggled(new Set());
  };

  const levels: readonly { readonly level: ExpandLevel; readonly label: string }[] = [
    { level: 1, label: t('reports.heads') },
    { level: 2, label: t('reports.groups') },
    { level: 3, label: t('reports.ledgers') },
    { level: 4, label: t('reports.transactions') },
  ];

  // As far as the figures already in hand go. The postings of every account are a request
  // each, so those are opened by asking for them: level four, or one account at a time.
  const deepest: ExpandLevel = heads.every((head) =>
    head.groups.every((group) =>
      group.ledgers.every((ledger) => ledger.transactions !== undefined),
    ),
  )
    ? 4
    : 3;

  const nameOf = (row: ReportHead | ReportGroup | ReportLedger): string =>
    (isArabic && row.nameArabic) || row.name;

  // Filtered Heads based on search
  const filteredHeads = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return heads;

    return heads
      .map((head) => {
        const headMatch =
          head.name.toLowerCase().includes(term) ||
          (head.nameArabic && head.nameArabic.toLowerCase().includes(term));

        const matchedGroups = head.groups
          .map((group) => {
            const groupMatch =
              group.name.toLowerCase().includes(term) ||
              group.code.toLowerCase().includes(term);

            const matchedLedgers = group.ledgers.filter((ledger) => {
              return (
                ledger.name.toLowerCase().includes(term) ||
                ledger.code.toLowerCase().includes(term)
              );
            });

            if (groupMatch || headMatch) {
              return group;
            }

            if (matchedLedgers.length > 0) {
              return { ...group, ledgers: matchedLedgers };
            }

            return null;
          })
          .filter((g): g is ReportGroup => g !== null);

        if (headMatch) return head;

        if (matchedGroups.length > 0) {
          return { ...head, groups: matchedGroups };
        }

        return null;
      })
      .filter((h): h is ReportHead => h !== null);
  }, [heads, search]);

  // Recomputed Subtotals per Group
  const groupSubtotals = useMemo(() => {
    const map = new Map<string, Record<string, number>>();

    heads.forEach((h) => {
      h.groups.forEach((g) => {
        if (g.subtotals) {
          map.set(g.id, { ...g.subtotals } as Record<string, number>);
          return;
        }

        const totals: Record<string, number> = {};
        columns.forEach((col) => {
          totals[col.key] = g.ledgers.reduce(
            (sum, l) => sum + (l.figures[col.key] ?? 0),
            0,
          );
        });
        map.set(g.id, totals);
      });
    });

    return map;
  }, [heads, columns]);

  // Recomputed Subtotals per Head
  const headSubtotals = useMemo(() => {
    const map = new Map<string, Record<string, number>>();

    heads.forEach((h) => {
      if (h.subtotals) {
        map.set(h.id, { ...h.subtotals } as Record<string, number>);
        return;
      }

      const totals: Record<string, number> = {};
      columns.forEach((col) => {
        totals[col.key] = h.groups.reduce((sum, g) => {
          const gTotals = groupSubtotals.get(g.id);
          return sum + (gTotals?.[col.key] ?? 0);
        }, 0);
      });
      map.set(h.id, totals);
    });

    return map;
  }, [heads, columns, groupSubtotals]);

  // Recomputed Overall Grand Totals
  const computedGrandTotals = useMemo(() => {
    if (customGrandTotals) return customGrandTotals;

    const totals: Record<string, number> = {};
    columns.forEach((col) => {
      totals[col.key] = heads.reduce((sum, h) => {
        const hTotals = headSubtotals.get(h.id);
        return sum + (hTotals?.[col.key] ?? 0);
      }, 0);
    });
    return totals;
  }, [customGrandTotals, columns, heads, headSubtotals]);

  // Total counts for stats
  const totalLedgerCount = useMemo(() => {
    return heads.reduce(
      (acc, h) => acc + h.groups.reduce((gAcc, g) => gAcc + g.ledgers.length, 0),
      0,
    );
  }, [heads]);

  const totalGroupCount = useMemo(() => {
    return heads.reduce((acc, h) => acc + h.groups.length, 0);
  }, [heads]);

  const formatVal = (
    val: number | undefined,
    col: ReportColumn,
    row: unknown,
    level: 'head' | 'group' | 'ledger' | 'total',
  ): React.JSX.Element => {
    if (col.render) {
      return <>{col.render(val, row, level)}</>;
    }

    if (val === undefined || Number.isNaN(val)) {
      return <span className="text-ink-subtle">—</span>;
    }

    if (col.blankZero && Math.abs(val) < 0.0001) {
      return <span className="text-ink-subtle">—</span>;
    }

    return (
      <span
        className={clsx(
          'font-mono tabular-nums',
          val < 0 && 'text-red-600 dark:text-red-400',
        )}
      >
        {col.blankZero ? money(val) : moneyAlways(val)}
      </span>
    );
  };

  const isEmpty = heads.length === 0 || totalLedgerCount === 0;

  if (isEmpty) {
    return (
      <div className="card p-8 text-center text-ink-muted">
        <p className="text-sm font-medium">{emptyMessage ?? t('reports.none')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {extraHeader}

      {/* Top Interactive Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-ink-muted uppercase tracking-wider me-1">
            {t('reports.hierarchyLevels')}:
          </span>

          <div
            role="group"
            aria-label={t('reports.hierarchyLevels')}
            className="inline-flex max-w-full rounded-lg bg-surface-2 p-1 border border-line"
          >
            {levels.map((option) => (
              <button
                key={option.level}
                type="button"
                aria-pressed={level === option.level}
                onClick={() => setLevel(option.level)}
                className={clsx(
                  'rounded-md px-2.5 py-1 text-xs font-semibold transition max-[22.5rem]:px-1',
                  level === option.level
                    ? 'bg-surface text-ink shadow-2xs'
                    : 'text-ink-muted hover:bg-surface hover:text-ink',
                )}
              >
                {option.level}. {option.label}
              </button>
            ))}
          </div>

          <div className="hidden sm:flex items-center gap-1.5 ms-2">
            <button
              type="button"
              onClick={() => setLevel(deepest)}
              className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink hover:bg-surface-2 transition"
            >
              {t('common.expandAll')}
            </button>
            <button
              type="button"
              onClick={() => setLevel(1)}
              className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink hover:bg-surface-2 transition"
            >
              {t('common.collapseAll')}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 max-sm:w-full">
          <div className="relative min-w-44 max-sm:flex-1">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('reports.searchAccounts')}
              aria-label={t('reports.searchAccounts')}
              className="field-input-sm w-full pe-8 text-xs [&::-webkit-search-cancel-button]:hidden"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label={t('common.clear')}
                className="absolute inset-y-0 end-1.5 my-auto grid size-6 place-items-center rounded text-ink-muted hover:text-ink"
              >
                <IconClose className="size-3.5" />
              </button>
            )}
          </div>

          <span className="hidden md:inline-block text-xs font-medium text-ink-subtle">
            {t('reports.headCount', { count: heads.length })} ·{' '}
            {t('reports.groupCount', { count: totalGroupCount })} ·{' '}
            {t('reports.accountCount', { count: totalLedgerCount })}
          </span>
        </div>
      </div>

      {/* Main Hierarchical Tree Grid */}
      <div className="card overflow-hidden border border-line shadow-sm">
        <div className="overflow-x-auto">
          <table className="table hierarchy-table min-w-full text-xs">
            <thead>
              <tr className="border-b-2 border-line bg-surface-3 text-ink-muted font-bold uppercase tracking-wider text-[11px]">
                {/* A minimum from `sm` up only. On a phone the first column is
                    pinned and capped so the figures have the rest of the screen; a
                    fixed minimum here outranked the cap, took 320 of 364 pixels and
                    left the amounts off the edge. It grows with the screen, so a
                    trial balance's six columns of figures fit beside it on a laptop
                    — at 20rem throughout, the closing balances were behind a
                    sideways scroll at 1024 and 1280 pixels. The heading wraps for
                    the same reason: on one line it was wider than the minimum. */}
                <th className="py-3 px-4 text-start whitespace-normal sm:min-w-[13rem] xl:min-w-[16rem] 2xl:min-w-[20rem]">
                  <span>{t('reports.accountHierarchy')}</span>
                </th>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    style={col.width ? { width: col.width } : undefined}
                    className={clsx(
                      'py-3 px-3 whitespace-nowrap',
                      col.align === 'start' && 'text-start',
                      col.align === 'center' && 'text-center',
                      (!col.align || col.align === 'end') && 'text-end',
                    )}
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-line/60">
              {filteredHeads.map((head) => {
                const isHeadExpanded = isOpen(HEAD, head.id);
                const hTotals = headSubtotals.get(head.id) ?? {};
                const tone =
                  (head.badgeTone ? TONE_CLASSES[head.badgeTone] : undefined) ??
                  DEFAULT_TONE;

                const headLedgersCount = head.groups.reduce(
                  (s, g) => s + g.ledgers.length,
                  0,
                );

                return (
                  <Fragment key={head.id}>
                    {/* ======================================================== */}
                    {/* LEVEL 1: ACCOUNT HEAD (Asset / Liability / Equity etc.)   */}
                    {/* ======================================================== */}
                    <tr
                      onClick={() => toggle(HEAD, head.id)}
                      className={clsx(
                        'cursor-pointer transition-colors font-bold select-none',
                        tone.bg,
                        'hover:bg-primary-500/10 border-t-2 border-line-strong',
                      )}
                    >
                      <td className="py-2.5 px-2 sm:px-4">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 sm:gap-x-2">
                          <span
                            className={clsx(
                              'no-print inline-flex size-5 shrink-0 items-center justify-center rounded transition-transform text-ink-muted',
                              isHeadExpanded ? 'rotate-90' : 'rotate-0',
                            )}
                          >
                            <IconChevron className="size-3.5" />
                          </span>

                          <span
                            className={clsx(
                              'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] uppercase border shadow-2xs font-extrabold sm:text-xs sm:tracking-wider sm:whitespace-nowrap',
                              tone.badge,
                            )}
                          >
                            {head.headId}. {nameOf(head)}
                          </span>

                          <span className="hidden text-[11px] font-medium text-ink-subtle sm:inline">
                            ({t('reports.groupCount', { count: head.groups.length })} ·{' '}
                            {t('reports.accountCount', { count: headLedgersCount })})
                          </span>
                        </div>
                      </td>

                      {columns.map((col) => (
                        <td
                          key={col.key}
                          className={clsx(
                            'py-2.5 px-3 font-mono font-bold whitespace-nowrap',
                            col.align === 'start' && 'text-start',
                            col.align === 'center' && 'text-center',
                            (!col.align || col.align === 'end') && 'text-end',
                          )}
                        >
                          {formatVal(hTotals[col.key], col, head, 'head')}
                        </td>
                      ))}
                    </tr>

                    {/* Groups under Head */}
                    {isHeadExpanded &&
                      head.groups.map((group) => {
                        const isGroupExpanded = isOpen(GROUP, group.id);
                        const gTotals = groupSubtotals.get(group.id) ?? {};

                        return (
                          <Fragment key={group.id}>
                            {/* ================================================== */}
                            {/* LEVEL 2: GROUP (Current Assets, Fixed Assets etc.) */}
                            {/* ================================================== */}
                            <tr
                              onClick={() => toggle(GROUP, group.id)}
                              className="cursor-pointer bg-surface-2/60 hover:bg-surface-3 transition-colors font-semibold select-none border-t border-line/40"
                            >
                              <td className="py-2 ps-3 pe-2 sm:ps-8 sm:pe-4">
                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 sm:gap-x-2">
                                  <span
                                    className={clsx(
                                      'no-print inline-flex size-4 shrink-0 items-center justify-center rounded transition-transform text-ink-muted',
                                      isGroupExpanded ? 'rotate-90' : 'rotate-0',
                                    )}
                                  >
                                    <IconChevron className="size-3" />
                                  </span>

                                  <span className="font-mono text-[11px] text-ink-muted bg-surface-3 border border-line px-1.5 py-0.2 rounded font-medium">
                                    {group.code}
                                  </span>

                                  <span className="text-ink font-semibold">
                                    {nameOf(group)}
                                  </span>

                                  <span className="hidden text-[10px] text-ink-subtle font-normal sm:inline">
                                    (
                                    {t('reports.accountCount', {
                                      count: group.ledgers.length,
                                    })}
                                    )
                                  </span>
                                </div>
                              </td>

                              {columns.map((col) => (
                                <td
                                  key={col.key}
                                  className={clsx(
                                    'py-2 px-3 font-mono font-semibold whitespace-nowrap text-ink',
                                    col.align === 'start' && 'text-start',
                                    col.align === 'center' && 'text-center',
                                    (!col.align || col.align === 'end') && 'text-end',
                                  )}
                                >
                                  {formatVal(gTotals[col.key], col, group, 'group')}
                                </td>
                              ))}
                            </tr>

                            {/* Ledgers under Group */}
                            {isGroupExpanded &&
                              group.ledgers.map((ledger) => {
                                const opens = isAccount(ledger);
                                const isLedgerExpanded =
                                  opens && isOpen(LEDGER, ledger.id);

                                return (
                                  <Fragment key={ledger.id}>
                                    {/* ============================================== */}
                                    {/* LEVEL 3: LEDGER / INDIVIDUAL ACCOUNT           */}
                                    {/* ============================================== */}
                                    <tr
                                      onClick={
                                        opens
                                          ? () => toggle(LEDGER, ledger.id)
                                          : undefined
                                      }
                                      className={clsx(
                                        'transition-colors border-t border-line/30',
                                        opens && 'cursor-pointer select-none',
                                        isLedgerExpanded
                                          ? 'bg-primary-50/40 dark:bg-primary-950/20'
                                          : 'hover:bg-surface-2/40',
                                      )}
                                    >
                                      <td className="py-1.5 ps-3 pe-2 sm:ps-14 sm:pe-4">
                                        {/* Wraps, so a ledger's own buttons go
                                            under its name on a phone rather than
                                            squeezing it to a word a line, and on a
                                            laptop a long code and the name go one
                                            above the other rather than holding the
                                            column wide enough for both side by
                                            side — imported codes run to twenty-odd
                                            unbroken characters. */}
                                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 sm:gap-x-2">
                                          <span
                                            className={clsx(
                                              'no-print inline-flex size-3.5 shrink-0 items-center justify-center rounded transition-transform text-ink-subtle hover:text-ink',
                                              isLedgerExpanded ? 'rotate-90' : 'rotate-0',
                                              !opens && 'invisible',
                                            )}
                                          >
                                            <IconChevron className="size-2.5" />
                                          </span>

                                          <span className="font-mono text-xs font-bold text-primary-700 dark:text-primary-400">
                                            {ledger.code}
                                          </span>

                                          <span className="text-ink font-medium">
                                            {nameOf(ledger)}
                                          </span>

                                          {ledgerActions && opens && (
                                            <span
                                              className="flex w-full shrink-0 flex-wrap items-center gap-1 sm:ms-auto sm:w-auto sm:flex-nowrap"
                                              onClick={(event) => event.stopPropagation()}
                                              onKeyDown={(event) =>
                                                event.stopPropagation()
                                              }
                                            >
                                              {ledgerActions(ledger.id)}
                                            </span>
                                          )}
                                        </div>
                                      </td>

                                      {columns.map((col) => (
                                        <td
                                          key={col.key}
                                          className={clsx(
                                            'py-1.5 px-3 whitespace-nowrap',
                                            col.align === 'start' && 'text-start',
                                            col.align === 'center' && 'text-center',
                                            (!col.align || col.align === 'end') &&
                                              'text-end',
                                          )}
                                        >
                                          {formatVal(
                                            ledger.figures[col.key],
                                            col,
                                            ledger,
                                            'ledger',
                                          )}
                                        </td>
                                      ))}
                                    </tr>

                                    {/* ============================================== */}
                                    {/* LEVEL 4: TRANSACTIONS / DETAILS (POSTINGS)     */}
                                    {/* ============================================== */}
                                    {isLedgerExpanded && (
                                      <tr className="bg-surface-2/30 border-y border-line">
                                        <td
                                          colSpan={columns.length + 1}
                                          className="p-2 sm:p-3 sm:ps-16 sm:pe-6"
                                        >
                                          {/* Held in view on a phone, where the
                                              row it opens under is wider than the
                                              screen: pinned to the visible edge and
                                              as wide as the screen, with its own
                                              table scrolling inside it. */}
                                          <div className="sticky start-2 w-[calc(100vw-3rem)] rounded-xl border border-line bg-surface p-3 shadow-inner sm:static sm:w-auto">
                                            <LedgerPostings
                                              ledger={ledger}
                                              fromDate={fromDate}
                                              toDate={toDate}
                                              cashOnly={cashOnly}
                                            />
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </Fragment>
                                );
                              })}

                            {/* Group Subtotal Row */}
                            {isGroupExpanded && (
                              <tr className="bg-surface-2/40 text-ink-muted text-[11px] font-semibold border-b border-line">
                                <td className="py-1.5 ps-3 pe-2 text-start italic sm:ps-10 sm:pe-4">
                                  {t('reports.subtotal')} {nameOf(group)}
                                </td>
                                {columns.map((col) => (
                                  <td
                                    key={col.key}
                                    className={clsx(
                                      'py-1.5 px-3 font-mono whitespace-nowrap text-end',
                                      col.align === 'start' && 'text-start',
                                      col.align === 'center' && 'text-center',
                                    )}
                                  >
                                    {formatVal(gTotals[col.key], col, group, 'group')}
                                  </td>
                                ))}
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}

                    {/* Head Subtotal Row */}
                    {isHeadExpanded && (
                      <tr className="bg-surface-3 text-ink text-xs font-bold border-b-2 border-line">
                        <td className="py-2 ps-2 pe-2 text-start uppercase sm:ps-6 sm:pe-4">
                          {t('reports.totalHead')} {nameOf(head)}
                        </td>
                        {columns.map((col) => (
                          <td
                            key={col.key}
                            className={clsx(
                              'py-2 px-3 font-mono whitespace-nowrap text-end font-extrabold',
                              col.align === 'start' && 'text-start',
                              col.align === 'center' && 'text-center',
                            )}
                          >
                            {formatVal(hTotals[col.key], col, head, 'head')}
                          </td>
                        ))}
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>

            {/* Grand Total Footer */}
            <tfoot className="border-t-3 border-line-strong bg-surface-3 font-bold text-xs">
              <tr className="border-b border-line text-ink">
                <td className="py-3 px-2 text-start text-sm uppercase tracking-wider font-black sm:px-4">
                  {t('reports.grandTotal')} ({currency})
                </td>
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={clsx(
                      'py-3 px-3 font-mono font-black text-sm whitespace-nowrap',
                      col.align === 'start' && 'text-start',
                      col.align === 'center' && 'text-center',
                      (!col.align || col.align === 'end') && 'text-end',
                    )}
                  >
                    {formatVal(
                      computedGrandTotals[col.key],
                      col,
                      computedGrandTotals,
                      'total',
                    )}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Balance Verification Banner (e.g. for Trial Balance & Balance Sheet) */}
      {isBalanced !== undefined && (
        <div
          className={clsx(
            'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm font-semibold transition',
            isBalanced
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100'
              : 'border-red-200 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-100',
          )}
        >
          <div className="flex items-center gap-2">
            <span
              className={clsx(
                'size-2.5 rounded-full',
                isBalanced ? 'bg-emerald-500' : 'bg-red-500 animate-pulse',
              )}
            />
            <span>
              {isBalanced ? t('reports.balancedBooks') : t('reports.unbalancedBooks')}
            </span>
          </div>

          <span className="text-xs font-mono font-medium">{currency}</span>
        </div>
      )}

      {bottomNote}
    </div>
  );
}

/**
 * One account's postings under its row: the ones the report came with, or read from its
 * statement when the row is opened.
 *
 * A query rather than something the row's click fetches, so running the report for other
 * dates reads them again, and one that could not be read says so instead of claiming the
 * account had none.
 */
function LedgerPostings({
  ledger,
  fromDate = '',
  toDate = '',
  cashOnly,
}: {
  readonly ledger: ReportLedger;
  readonly fromDate?: string | undefined;
  readonly toDate?: string | undefined;
  readonly cashOnly: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const inHand = ledger.transactions;

  const statement = useQuery<LedgerStatementResponse, ApiError>({
    queryKey: [
      'ledger-statement',
      ledger.id,
      fromDate,
      toDate,
      cashOnly ? 'cash' : 'postings',
    ],
    queryFn: () => fetchLedgerStatement(ledger.id, fromDate, toDate, cashOnly),
    enabled: inHand === undefined && fromDate !== '' && toDate !== '',
  });

  const postings: readonly ReportTransaction[] =
    inHand ??
    (statement.data?.lines ?? []).map((line, index) => ({
      id: `${line.voucherId}-${index}`,
      voucherId: line.voucherId,
      date: line.date,
      voucherNumber: line.voucherNumber,
      voucherType: line.voucherType,
      referenceNumber: line.referenceNumber,
      particulars: line.contraLedgerNames.join(', ') || undefined,
      narration: line.narration,
      debit: line.debit,
      credit: line.credit,
      balance: line.runningBalance,
    }));

  const opening = inHand ? ledger.openingBalance : statement.data?.openingBalance;
  const isLoading = inHand === undefined && statement.isLoading;
  // The day book's lines carry no balance, and a list of only the postings that moved
  // cash has none worth the name.
  const hasBalance = !cashOnly && postings.some((line) => line.balance !== undefined);
  const amount = (value: number | undefined): string =>
    value !== undefined && value !== 0 ? money(value) : '—';

  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-line pb-2 mb-2">
        <span className="text-[11px] font-bold text-ink uppercase tracking-wider">
          {t('reports.transactionDetails')}:{' '}
          <span className="text-primary-600 dark:text-primary-400 font-mono">
            {ledger.code} — {ledger.name}
          </span>
        </span>

        {!isLoading && !statement.isError && (
          <span className="shrink-0 text-[10px] text-ink-muted">
            {t('reports.entryCount', { count: postings.length })}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="py-4 space-y-2">
          <div className="skeleton h-4 w-48 mx-auto rounded" />
          <div className="skeleton h-4 w-72 mx-auto rounded" />
        </div>
      ) : statement.isError ? (
        <div role="alert" className="py-3 text-center text-xs">
          <p className="text-red-700 dark:text-red-300">
            {statement.error.detail || statement.error.code}
          </p>
          <button
            type="button"
            onClick={() => void statement.refetch()}
            className="mt-1 font-semibold text-ink underline underline-offset-2"
          >
            {t('common.retry')}
          </button>
        </div>
      ) : postings.length === 0 ? (
        <p className="py-3 text-center text-xs text-ink-muted italic">
          {t('reports.noTransactionsPeriod')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          {/* Scrolls inside the panel on a phone rather than squeezing seven columns into
              its width. */}
          <table className="w-full min-w-[40rem] text-xs border-collapse sm:min-w-0">
            <thead>
              <tr className="border-b border-line text-[10px] font-bold text-ink-muted uppercase">
                <th className="py-1 px-2 text-start w-24">{t('reports.date')}</th>
                <th className="py-1 px-2 text-start w-28">{t('reports.voucherNo')}</th>
                <th className="py-1 px-2 text-start w-28">{t('reports.type')}</th>
                <th className="py-1 px-3 text-start">{t('reports.particulars')}</th>
                <th className="py-1 px-2 text-end w-28">
                  {cashOnly ? t('reports.cashIn') : t('reports.debit')}
                </th>
                <th className="py-1 px-2 text-end w-28">
                  {cashOnly ? t('reports.cashOut') : t('reports.credit')}
                </th>
                {hasBalance && (
                  <th className="py-1 px-2 text-end w-28">{t('reports.balance')}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line/40">
              {hasBalance && opening !== undefined && opening !== 0 && (
                <tr className="text-ink-muted">
                  <td colSpan={6} className="py-1.5 px-2 italic">
                    {t('reports.openingBalance')}
                  </td>
                  <td className="py-1.5 px-2 text-end font-mono tabular-nums">
                    {moneyAlways(opening)}
                  </td>
                </tr>
              )}
              {postings.map((posting) => {
                const particulars = Array.isArray(posting.particulars)
                  ? posting.particulars.join(', ')
                  : posting.particulars;

                return (
                  <tr key={posting.id} className="hover:bg-surface-2 transition-colors">
                    <td className="py-1.5 px-2 font-mono text-ink-muted whitespace-nowrap">
                      {posting.date}
                    </td>
                    <td className="py-1.5 px-2">
                      <VoucherLink
                        voucherId={posting.voucherId}
                        number={posting.voucherNumber}
                      />
                    </td>
                    <td className="py-1.5 px-2 text-ink-muted whitespace-nowrap">
                      <VoucherTypeName type={posting.voucherType} />
                    </td>
                    <td className="py-1.5 px-3 text-ink">
                      <div>{particulars || posting.narration || '—'}</div>
                      {posting.narration &&
                        particulars &&
                        particulars !== posting.narration && (
                          <span className="text-[10px] text-ink-muted italic block">
                            {posting.narration}
                          </span>
                        )}
                    </td>
                    {/* A credit on the account opposite the cash is the cash coming in. */}
                    <td className="py-1.5 px-2 text-end font-mono tabular-nums">
                      {amount(cashOnly ? posting.credit : posting.debit)}
                    </td>
                    <td className="py-1.5 px-2 text-end font-mono tabular-nums">
                      {amount(cashOnly ? posting.debit : posting.credit)}
                    </td>
                    {hasBalance && (
                      <td className="py-1.5 px-2 text-end font-mono tabular-nums font-semibold text-ink">
                        {posting.balance === undefined
                          ? '—'
                          : moneyAlways(posting.balance)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
