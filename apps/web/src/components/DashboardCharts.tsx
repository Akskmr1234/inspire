import { useId, useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { useCurrency } from '@/lib/currency';
import type { ApiError } from '@/lib/api';
import {
  LONGEST_PERIOD_DAYS,
  PAYMENT_MODE_KEYS,
  PERIODS,
  allZero,
  daysIn,
  fetchDashboardCharts,
  firstDayOfWeek,
  formatKey,
  rangeOf,
  sharesOf,
  type DashboardCharts as Charts,
  type DateRange,
  type EmployeeSales,
  type MonthlyTradingPoint,
  type Period,
  type RankedSales,
  type ReceivableAge,
} from '@/lib/dashboardCharts';
import { showsAsZero, useMoney } from '@/lib/money';
import { useSession } from '@/stores/session';
import { ChartCard, ChartTable } from '@/components/charts/ChartParts';
import { AreaChart } from '@/components/charts/AreaChart';
import { ColumnChart, type ColumnSeries } from '@/components/charts/ColumnChart';
import { BarRows } from '@/components/charts/BarRows';
import { DoughnutChart, type DoughnutSlice } from '@/components/charts/DoughnutChart';
import { quantityText } from '@/lib/quantity';

const SALES = 'var(--app-chart-1)';
const PURCHASES = 'var(--app-chart-2)';
const LOSS = 'var(--app-chart-loss)';
// Written out in full rather than built from a template: the steps are plain custom
// properties, and a name assembled at run time is one nobody can search for.
const AGES = [
  'var(--app-chart-age-1)',
  'var(--app-chart-age-2)',
  'var(--app-chart-age-3)',
  'var(--app-chart-age-4)',
  'var(--app-chart-age-5)',
];
// One colour per person, in a fixed order, and a neutral for everyone after them.
const WHO = [
  'var(--app-chart-who-1)',
  'var(--app-chart-who-2)',
  'var(--app-chart-who-3)',
  'var(--app-chart-who-4)',
  'var(--app-chart-who-5)',
  'var(--app-chart-who-6)',
];
const WHO_OTHER = 'var(--app-chart-who-other)';

/** The fewest days the daily chart draws, as the server has it. */
const SHORTEST_DAILY = 7;

/**
 * The charts under the dashboard's figures: how trading has gone over time.
 *
 * One fixed set for every firm rather than panels somebody has to arrange, each one
 * drawn from the report it summarises - the sales and purchase registers and the
 * books - so a chart and that report always agree. A chart the reader may not open
 * the report for is not drawn at all, rather than drawn flat: a flat line says
 * nothing was sold.
 */
export function DashboardCharts({
  otherwise = null,
}: {
  /** What stands here instead for a reader who may read none of the charts. */
  readonly otherwise?: React.JSX.Element | null;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { language } = useSession();
  // Where the reader is decides the day their week starts, so their region's tag, not
  // the app's language: an English screen in Riyadh still has Sunday's week.
  const weekStart = useMemo(
    () => firstDayOfWeek(typeof navigator === 'undefined' ? '' : navigator.language),
    [],
  );
  const [period, setPeriod] = useState<Period>('today');
  const [custom, setCustom] = useState<DateRange>(() =>
    rangeOf('thisWeek', new Date(), weekStart),
  );
  const range = period === 'custom' ? custom : rangeOf(period, new Date(), weekStart);
  const length = daysIn(range);
  const valid = length >= 1 && length <= LONGEST_PERIOD_DAYS;

  const charts = useQuery<Charts, ApiError>({
    queryKey: ['dashboard-charts', range.from, range.to],
    queryFn: () => fetchDashboardCharts(range),
    enabled: valid,
    // The charts in front of the reader stay up while the next period's are read,
    // rather than every card collapsing to a skeleton at each click.
    placeholderData: keepPreviousData,
  });

  const name =
    period === 'custom' ? describeRange(range, language) : t(`charts.periods.${period}`);

  const picker = (
    <PeriodPicker
      period={period}
      range={range}
      valid={valid}
      onPeriod={(next) => {
        // A custom period starts from whatever was on screen, ready to adjust.
        if (next === 'custom' && period !== 'custom') setCustom(range);
        setPeriod(next);
      }}
      onCustom={setCustom}
    />
  );

  // A reader who may read none of the reports behind them gets no charts at all - not
  // even the period picker, which would have nothing to change.
  if (charts.data && !anyChart(charts.data)) return otherwise;

  // One section throughout, so the picker stays where it is - and keeps the focus -
  // while the cards under it change from skeletons to charts.
  return (
    <ChartSection picker={picker} busy={charts.isFetching}>
      {charts.isPending ? (
        Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className={`card card-body h-72 ${index === 0 ? 'lg:col-span-2' : ''}`}
          >
            <span className="skeleton block h-3 w-2/5 rounded" />
            <span className="skeleton mt-6 block h-44 w-full rounded" />
          </div>
        ))
      ) : charts.isError ? (
        <div role="alert" className="alert-error lg:col-span-2 xl:col-span-3">
          {t('charts.loadFailed')}
        </div>
      ) : (
        <ChartCards
          charts={charts.data}
          periodName={name}
          shortPeriod={length < SHORTEST_DAILY}
        />
      )}
    </ChartSection>
  );
}

/** Whether there is any chart at all the reader may read. */
function anyChart(charts: Charts): boolean {
  return [
    charts.dailySales,
    charts.months,
    charts.paymentModes,
    charts.topProducts,
    charts.topCategories,
    charts.receivables,
    charts.employees,
  ].some((chart) => chart !== null && chart !== undefined);
}

/** The charts' heading, the period they cover, and the cards. */
function ChartSection({
  picker,
  busy = false,
  children,
}: {
  readonly picker: React.ReactNode;
  readonly busy?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <section aria-label={t('charts.heading')} aria-busy={busy} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
          {t('charts.heading')}
        </h2>
        {picker}
      </div>
      {/*
        Dense, so a card that comes after a wide one fills the gap beside the card
        before it rather than leaving a hole, whichever charts this reader may see.
      */}
      <div
        className={clsx(
          'grid grid-flow-row-dense grid-cols-1 gap-3 transition-opacity sm:gap-4 lg:grid-cols-2 xl:grid-cols-3',
          busy && 'opacity-60',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** A range as a reader writes it: one day, or its first and last. */
function describeRange(range: DateRange, language: string): string {
  const day: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  };

  return range.from === range.to
    ? formatKey(range.from, language, day)
    : `${formatKey(range.from, language, { day: 'numeric', month: 'short' })} – ${formatKey(range.to, language, day)}`;
}

/**
 * The periods the charts can cover, one click each, and two dates for any other: every
 * chart of the period follows at once. The trend by month and what customers owe are
 * not a period's - they stay as at its last day.
 */
function PeriodPicker({
  period,
  range,
  valid,
  onPeriod,
  onCustom,
}: {
  readonly period: Period;
  readonly range: DateRange;
  readonly valid: boolean;
  readonly onPeriod: (period: Period) => void;
  readonly onCustom: (range: DateRange) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <div
        role="group"
        aria-label={t('charts.periods.label')}
        className="inline-flex flex-wrap rounded-lg border border-line bg-surface p-0.5"
      >
        {PERIODS.map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={period === one}
            onClick={() => onPeriod(one)}
            className={clsx(
              'rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
              period === one
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
            )}
          >
            {t(`charts.periods.${one}`)}
          </button>
        ))}
      </div>
      {period === 'custom' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor={fromId} className="text-ink-muted">
            {t('charts.periods.from')}
          </label>
          <input
            id={fromId}
            type="date"
            value={range.from}
            max={range.to}
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : errorId}
            onChange={(event) =>
              event.target.value && onCustom({ ...range, from: event.target.value })
            }
            className="field-input-sm w-auto"
          />
          <label htmlFor={toId} className="text-ink-muted">
            {t('charts.periods.to')}
          </label>
          <input
            id={toId}
            type="date"
            value={range.to}
            min={range.from}
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : errorId}
            onChange={(event) =>
              event.target.value && onCustom({ ...range, to: event.target.value })
            }
            className="field-input-sm w-auto"
          />
          {!valid && (
            <p
              id={errorId}
              role="alert"
              className="basis-full text-end text-red-600 dark:text-red-400"
            >
              {t('charts.periods.invalid', { days: LONGEST_PERIOD_DAYS })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ChartCards({
  charts,
  periodName,
  shortPeriod,
}: {
  readonly charts: Charts;
  readonly periodName: string;
  /** Whether the period is shorter than the week the daily chart always draws. */
  readonly shortPeriod: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { language } = useSession();
  const { moneyAlways } = useMoney();
  const named = useCurrency();
  const currency = charts.currency ? named.label(charts.currency) : charts.currency;
  const withCurrency = (note: string): string =>
    currency ? `${note} · ${currency}` : note;

  const cards: React.JSX.Element[] = [];

  if (charts.dailySales) {
    const days = charts.dailySales;
    const total = days.reduce((sum, day) => sum + day.sales, 0);
    const bills = days.reduce((sum, day) => sum + day.bills, 0);

    cards.push(
      <ChartCard
        key="daily"
        className="lg:col-span-2"
        title={t('charts.dailySales')}
        subtitle={withCurrency(
          t('charts.withTaxIn', {
            period: shortPeriod ? t('charts.lastSevenDays') : periodName,
          }),
        )}
        headline={
          <Headline
            figure={moneyAlways(total)}
            note={t('charts.bills', { count: bills, n: bills.toLocaleString() })}
          />
        }
        table={
          <ChartTable
            head={[t('charts.date'), t('charts.billsHeading'), t('charts.sales')]}
            rows={days.map((day) => [
              formatKey(day.date, language, {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              }),
              day.bills.toLocaleString(),
              moneyAlways(day.sales),
            ])}
          />
        }
      >
        {allZero(days.map((day) => day.sales)) ? (
          <Quiet message={t('charts.noSalesPeriod')} />
        ) : (
          <AreaChart
            label={t('charts.dailySales')}
            format={moneyAlways}
            points={days.map((day) => ({
              key: day.date,
              value: day.sales,
              label: formatKey(day.date, language, { day: 'numeric', month: 'short' }),
              title: formatKey(day.date, language, {
                weekday: 'short',
                day: 'numeric',
                month: 'long',
              }),
              note: t('charts.bills', {
                count: day.bills,
                n: day.bills.toLocaleString(),
              }),
            }))}
          />
        )}
      </ChartCard>,
    );
  }

  if (charts.paymentModes) {
    const modes = [...charts.paymentModes].sort((a, b) => b.amount - a.amount);
    const shares = sharesOf(modes.map((mode) => mode.amount));
    const total = modes.reduce((sum, mode) => sum + mode.amount, 0);
    const bills = modes.reduce((sum, mode) => sum + mode.bills, 0);
    const name = (mode: number): string => {
      const key = PAYMENT_MODE_KEYS[mode];
      return key ? t(key) : String(mode);
    };
    const percent = (share: number | null): string =>
      share === null
        ? ''
        : share.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 0 });

    cards.push(
      <ChartCard
        key="modes"
        title={t('charts.paymentModes')}
        subtitle={withCurrency(periodName)}
        headline={
          modes.length > 0 ? (
            <Headline
              figure={moneyAlways(total)}
              note={t('charts.bills', { count: bills, n: bills.toLocaleString() })}
            />
          ) : undefined
        }
        table={
          <ChartTable
            head={[
              t('charts.mode'),
              t('charts.billsHeading'),
              t('charts.amount'),
              t('charts.share'),
            ]}
            rows={modes.map((mode, index) => [
              name(mode.mode),
              mode.bills.toLocaleString(),
              moneyAlways(mode.amount),
              percent(shares[index] ?? null),
            ])}
          />
        }
      >
        {modes.length === 0 ? (
          <Quiet message={t('charts.noSalesPeriod')} />
        ) : (
          <BarRows
            share
            rows={modes.map((mode, index) => ({
              key: String(mode.mode),
              label: name(mode.mode),
              detail: t('charts.bills', {
                count: mode.bills,
                n: mode.bills.toLocaleString(),
              }),
              value: shares[index] ?? 0,
              figure: moneyAlways(mode.amount),
              note: percent(shares[index] ?? null),
            }))}
          />
        )}
      </ChartCard>,
    );
  }

  if (charts.employees) {
    cards.push(
      <EmployeeCards
        key="employees"
        employees={charts.employees}
        subtitle={withCurrency(t('charts.employees.beforeTax', { period: periodName }))}
        format={moneyAlways}
      />,
    );
  }

  if (charts.months) {
    cards.push(
      <MonthCards
        key="months"
        months={charts.months}
        format={moneyAlways}
        withCurrency={withCurrency}
      />,
    );
  }

  if (charts.topProducts) {
    cards.push(
      <RankingCard
        key="products"
        title={t('charts.topProducts')}
        subtitle={withCurrency(t('charts.withTaxIn', { period: periodName }))}
        heading={t('charts.product')}
        rows={charts.topProducts}
        withCode
        format={moneyAlways}
      />,
    );
  }

  if (charts.topCategories) {
    cards.push(
      <RankingCard
        key="categories"
        title={t('charts.topCategories')}
        subtitle={withCurrency(t('charts.withTaxIn', { period: periodName }))}
        heading={t('charts.category')}
        rows={charts.topCategories}
        format={moneyAlways}
      />,
    );
  }

  if (charts.receivables) {
    cards.push(
      <AgeingCard
        key="receivables"
        ages={charts.receivables}
        onAccount={charts.receivablesOnAccount ?? 0}
        subtitle={withCurrency(t('charts.byDaysOverdue'))}
        format={moneyAlways}
      />,
    );
  }

  return <>{cards}</>;
}

/** How many people get a colour of their own before the rest are folded into Others. */
const NAMED = WHO.length;

/**
 * Who sold what in the period: each person's share of the sales and of the profit as
 * rings, and everyone ranked with their margin.
 *
 * A person keeps one colour on all three cards - their place by sales - so the eye can
 * follow them from one to the next; past the sixth, the rings fold the rest into
 * Others, and the ranking still names them all.
 */
function EmployeeCards({
  employees,
  subtitle,
  format,
}: {
  readonly employees: readonly EmployeeSales[];
  readonly subtitle: string;
  readonly format: (value: number) => string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const ranked = [...employees].sort((a, b) => b.sales - a.sales);
  const colorOf = (index: number): string => WHO[index] ?? WHO_OTHER;
  const withProfit = ranked.some((one) => one.profit !== null);
  const totalSales = ranked.reduce((sum, one) => sum + one.sales, 0);
  const totalProfit = ranked.reduce((sum, one) => sum + (one.profit ?? 0), 0);
  const bills = (count: number): string =>
    t('charts.bills', { count, n: count.toLocaleString() });
  const margin = (one: {
    readonly sales: number;
    readonly profit: number | null;
  }): string | null =>
    one.profit === null || one.sales === 0
      ? null
      : t('charts.employees.margin', {
          margin: (one.profit / one.sales).toLocaleString(undefined, {
            style: 'percent',
            maximumFractionDigits: 1,
          }),
        });

  // The first six by name, then everyone else as one: a seventh colour would be one
  // nobody could tell from its neighbour.
  const folded = ranked.length > NAMED + 1;
  const named = folded ? ranked.slice(0, NAMED) : ranked;
  const rest = folded ? ranked.slice(NAMED) : [];
  const others =
    rest.length > 0
      ? {
          name: t('charts.employees.others', { count: rest.length }),
          sales: rest.reduce((sum, one) => sum + one.sales, 0),
          profit: withProfit
            ? rest.reduce((sum, one) => sum + (one.profit ?? 0), 0)
            : null,
          bills: rest.reduce((sum, one) => sum + one.bills, 0),
        }
      : null;
  const slicesOf = (measure: 'sales' | 'profit'): DoughnutSlice[] => [
    ...named.map((one, index) => ({
      key: `${one.name}-${index}`,
      label: one.name,
      value: measure === 'sales' ? one.sales : (one.profit ?? 0),
      color: colorOf(index),
      figure: format(measure === 'sales' ? one.sales : (one.profit ?? 0)),
      detail: measure === 'sales' ? bills(one.bills) : margin(one),
    })),
    ...(others
      ? [
          {
            key: 'others',
            label: others.name,
            value: measure === 'sales' ? others.sales : (others.profit ?? 0),
            color: WHO_OTHER,
            figure: format(measure === 'sales' ? others.sales : (others.profit ?? 0)),
            detail: measure === 'sales' ? bills(others.bills) : margin(others),
          },
        ]
      : []),
  ];

  const table = (
    <ChartTable
      head={[
        t('charts.employees.employee'),
        t('charts.billsHeading'),
        t('charts.sales'),
        t('charts.share'),
        ...(withProfit ? [t('charts.profit'), t('charts.employees.marginHeading')] : []),
      ]}
      rows={ranked.map((one, index) => {
        const share = sharesOf(ranked.map((row) => row.sales))[index] ?? null;

        return [
          one.name,
          one.bills.toLocaleString(),
          format(one.sales),
          share === null
            ? ''
            : share.toLocaleString(undefined, {
                style: 'percent',
                maximumFractionDigits: 1,
              }),
          ...(withProfit
            ? [
                format(one.profit ?? 0),
                one.sales === 0 || one.profit === null
                  ? ''
                  : (one.profit / one.sales).toLocaleString(undefined, {
                      style: 'percent',
                      maximumFractionDigits: 1,
                    }),
              ]
            : []),
        ];
      })}
    />
  );

  const empty = <Quiet message={t('charts.employees.none')} />;

  return (
    <>
      <ChartCard
        key="employee-sales"
        title={t('charts.employees.salesTitle')}
        subtitle={subtitle}
        table={table}
      >
        {ranked.length === 0 ? (
          empty
        ) : (
          <DoughnutChart
            label={t('charts.employees.salesTitle')}
            slices={slicesOf('sales')}
            total={format(totalSales)}
            totalNote={t('charts.employees.totalSales')}
          />
        )}
      </ChartCard>
      {withProfit && (
        <ChartCard
          key="employee-profit"
          title={t('charts.employees.profitTitle')}
          subtitle={subtitle}
          table={table}
        >
          {ranked.length === 0 ? (
            empty
          ) : totalProfit <= 0 && ranked.every((one) => (one.profit ?? 0) <= 0) ? (
            <Quiet message={t('charts.employees.noProfit')} />
          ) : (
            <DoughnutChart
              label={t('charts.employees.profitTitle')}
              slices={slicesOf('profit')}
              total={format(totalProfit)}
              totalNote={t('charts.employees.totalProfit')}
            />
          )}
        </ChartCard>
      )}
      <ChartCard
        key="employee-ranking"
        title={t('charts.employees.rankingTitle')}
        subtitle={subtitle}
        table={table}
      >
        {ranked.length === 0 ? (
          empty
        ) : (
          <BarRows
            ordered
            rows={ranked.map((one, index) => ({
              key: `${one.name}-${index}`,
              label: one.name,
              detail: bills(one.bills),
              value: one.sales,
              figure: format(one.sales),
              // The margin alone beside the figure, so the name keeps its room; what
              // the margin comes to is on the profit ring and in the table.
              note: margin(one),
              color: folded && index >= NAMED ? WHO_OTHER : colorOf(index),
            }))}
          />
        )}
      </ChartCard>
    </>
  );
}

/** The figure a chart leads with, and a quieter line beside it. */
function Headline({
  figure,
  note,
}: {
  readonly figure: string;
  readonly note?: string | undefined;
}): React.JSX.Element {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      {/* Isolated, so that a loss keeps its minus before the figure on an Arabic screen. */}
      <bdi className="text-2xl font-semibold tracking-tight text-ink">{figure}</bdi>
      {note && <span className="text-xs text-ink-muted">{note}</span>}
    </p>
  );
}

/** What a chart with nothing to draw says instead of drawing a flat line. */
function Quiet({ message }: { readonly message: string }): React.JSX.Element {
  return (
    <p className="grid min-h-32 place-items-center rounded-lg bg-surface-2 px-4 text-center text-sm text-ink-subtle">
      {message}
    </p>
  );
}

/**
 * Sales and purchases month by month, and profit - two cards from one series of
 * months, since the books and the purchase register are read for the same twelve.
 * A fragment, so each card is its own cell of the grid.
 */
function MonthCards({
  months,
  format: moneyAlways,
  withCurrency,
}: {
  readonly months: readonly MonthlyTradingPoint[];
  readonly format: (value: number) => string;
  readonly withCurrency: (note: string) => string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { language } = useSession();
  const labels = months.map((month) =>
    formatKey(month.month, language, { month: 'short' }),
  );
  // Each month's year: the chart writes it where it changes, so a year that turns
  // inside the twelve is not read as one year.
  const sublabels = months.map((month) =>
    formatKey(month.month, language, { year: 'numeric' }),
  );
  const titles = months.map((month) =>
    formatKey(month.month, language, { month: 'long', year: 'numeric' }),
  );
  const monthNames = months.map((month) =>
    formatKey(month.month, language, { month: 'short', year: 'numeric' }),
  );

  const series: ColumnSeries[] = [];

  if (months.some((month) => month.sales !== null)) {
    series.push({
      key: 'sales',
      name: t('charts.sales'),
      color: SALES,
      values: months.map((month) => month.sales),
    });
  }

  if (months.some((month) => month.purchases !== null)) {
    series.push({
      key: 'purchases',
      name: t('charts.purchases'),
      color: PURCHASES,
      values: months.map((month) => month.purchases),
    });
  }

  const cards: React.JSX.Element[] = [];

  if (series.length > 0) {
    const title =
      series.length > 1
        ? t('charts.salesAndPurchases')
        : series[0]?.key === 'sales'
          ? t('charts.sales')
          : t('charts.purchases');

    cards.push(
      <ChartCard
        key="months"
        className="lg:col-span-2"
        title={title}
        subtitle={withCurrency(t('charts.lastYearBeforeTax'))}
        legend={series.map((one) => ({ name: one.name, color: one.color }))}
        table={
          <ChartTable
            head={[t('charts.month'), ...series.map((one) => one.name)]}
            rows={months.map((month, index) => [
              monthNames[index] ?? month.month,
              ...series.map((one) => moneyAlways(one.values[index] ?? 0)),
            ])}
          />
        }
      >
        {allZero(series.flatMap((one) => one.values)) ? (
          <Quiet message={t('charts.nothingYet')} />
        ) : (
          <ColumnChart
            label={title}
            labels={labels}
            sublabels={sublabels}
            titles={titles}
            series={series}
            format={moneyAlways}
            height={220}
          />
        )}
      </ChartCard>,
    );
  }

  if (months.some((month) => month.profit !== null)) {
    const profit: ColumnSeries = {
      key: 'profit',
      name: t('charts.profit'),
      color: SALES,
      values: months.map((month) => month.profit),
    };
    const total = months.reduce((sum, month) => sum + (month.profit ?? 0), 0);

    cards.push(
      <ChartCard
        key="profit"
        title={t('charts.profit')}
        subtitle={withCurrency(t('charts.lastYear'))}
        headline={
          <Headline figure={moneyAlways(total)} note={t('charts.twelveMonths')} />
        }
        legend={[
          { name: t('charts.profit'), color: SALES },
          { name: t('charts.loss'), color: LOSS },
        ]}
        table={
          <ChartTable
            head={[t('charts.month'), t('charts.profit')]}
            rows={months.map((month, index) => [
              monthNames[index] ?? month.month,
              moneyAlways(month.profit ?? 0),
            ])}
          />
        }
      >
        {allZero(profit.values) ? (
          <Quiet message={t('charts.nothingYet')} />
        ) : (
          <ColumnChart
            label={t('charts.profit')}
            labels={labels}
            sublabels={sublabels}
            titles={titles}
            series={[profit]}
            fillOf={(value) => (value < 0 ? LOSS : SALES)}
            // A loss is read as a loss of so much, not as a profit of minus so much.
            nameOf={(value) => (value < 0 ? t('charts.loss') : t('charts.profit'))}
            format={(value) => moneyAlways(Math.abs(value))}
            height={220}
          />
        )}
      </ChartCard>,
    );
  }

  return <>{cards}</>;
}

/** The period's best sellers, largest first, every figure written beside its bar. */
function RankingCard({
  title,
  subtitle,
  heading,
  rows,
  withCode = false,
  format,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly heading: string;
  readonly rows: readonly RankedSales[];
  readonly withCode?: boolean;
  readonly format: (value: number) => string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const quantity = (value: number): string =>
    t('charts.quantity', {
      quantity: quantityText(value),
    });

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      table={
        <ChartTable
          head={[
            heading,
            ...(withCode ? [t('charts.code')] : []),
            t('charts.quantityHeading'),
            t('charts.amount'),
          ]}
          rows={rows.map((row) => [
            row.label,
            ...(withCode ? [row.detail ?? ''] : []),
            quantityText(row.quantity),
            format(row.amount),
          ])}
        />
      }
    >
      {rows.length === 0 ? (
        <Quiet message={t('charts.noSalesPeriod')} />
      ) : (
        <BarRows
          ordered
          rows={rows.map((row, index) => ({
            key: `${row.label}-${index}`,
            label: row.label,
            value: row.amount,
            figure: format(row.amount),
            note: quantity(row.quantity),
          }))}
        />
      )}
    </ChartCard>
  );
}

/**
 * What customers owe, cut as the age-wise debtors report cuts it, in that order:
 * one hue stepping darker - lighter, in the dark theme - as the debt gets older. What is
 * on their accounts and in no bill has no age, so it comes last and in grey, and has no
 * bar where it is in their favour.
 */
function AgeingCard({
  ages,
  onAccount,
  subtitle,
  format,
}: {
  readonly ages: readonly ReceivableAge[];
  readonly onAccount: number;
  readonly subtitle: string;
  readonly format: (value: number) => string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const total = ages.reduce((sum, age) => sum + age.amount, onAccount);
  const beside = !showsAsZero(onAccount);
  const overdue = ages
    .filter((age) => age.fromDays > 0)
    .reduce((sum, age) => sum + age.amount, 0);

  const name = (age: ReceivableAge): string =>
    age.fromDays === 0
      ? t('charts.notDue')
      : age.toDays === null
        ? t('charts.overDays', { days: age.fromDays - 1 })
        : t('charts.dayRange', { from: age.fromDays, to: age.toDays });

  // Spread over the five steps whatever the number of buckets, oldest darkest.
  const colorOf = (index: number): string =>
    AGES[
      ages.length > 1 ? Math.round((index * (AGES.length - 1)) / (ages.length - 1)) : 0
    ] ?? SALES;

  return (
    <ChartCard
      title={t('charts.receivables')}
      subtitle={subtitle}
      headline={
        <Headline
          figure={format(total)}
          note={
            overdue > 0 ? t('charts.overdue', { amount: format(overdue) }) : undefined
          }
        />
      }
      table={
        <ChartTable
          head={[t('charts.daysOverdue'), t('charts.amount')]}
          rows={[
            ...ages.map((age) => [name(age), format(age.amount)]),
            ...(beside ? [[t('charts.onAccount'), format(onAccount)]] : []),
          ]}
        />
      }
    >
      {allZero([...ages.map((age) => age.amount), onAccount]) ? (
        <Quiet message={t('charts.nothingOwed')} />
      ) : (
        <BarRows
          rows={[
            ...ages.map((age, index) => ({
              key: `${age.fromDays}`,
              label: name(age),
              value: age.amount,
              figure: format(age.amount),
              color: colorOf(index),
            })),
            ...(beside
              ? [
                  {
                    key: 'on-account',
                    label: t('charts.onAccount'),
                    value: onAccount,
                    figure: format(onAccount),
                    color: WHO_OTHER,
                  },
                ]
              : []),
          ]}
        />
      )}
    </ChartCard>
  );
}
