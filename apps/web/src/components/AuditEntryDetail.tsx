import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { Spinner } from '@/components/ReportFrame';
import { StatusBadge, type StatusTone } from '@/components/StatusBadge';
import type { ApiError } from '@/lib/api';
import {
  mentionsIdentifiers,
  readAuditEntry,
  type AuditLine,
  type AuditReading,
  type AuditTable,
} from '@/lib/auditDetail';
import { auditChanges, fetchAuditLogNames, type AuditLogEntry } from '@/lib/auditLog';
import { localMoment } from '@/lib/dates';
import { labelFor, type Menu, type MenuEntry } from '@/lib/menu';
import { useMoney } from '@/lib/money';
import { Alert } from '@/pages/StockOperationsPage';

/** The colour each kind of change is marked with, in the list and here. */
export const ACTION_TONES: Readonly<Record<string, StatusTone>> = {
  Create: 'success',
  Update: 'info',
  Delete: 'danger',
};

const LINE_TONES: Readonly<Record<AuditLine['change'], StatusTone>> = {
  added: 'success',
  removed: 'danger',
  changed: 'info',
};

/** A text longer than this is given the whole width rather than a corner of the window. */
const LONG_TEXT = 60;

/**
 * One entry of the audit trail: who, when, and what the record said before and after, in
 * the words of its own screen. What the database wrote down is one tick away.
 */
export function AuditEntryDetail({
  entry,
}: {
  readonly entry: AuditLogEntry;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { places } = useMoney();
  const [whole, setWhole] = useState(false);
  const menu = useQueryClient().getQueryData<Menu>(['menu']);

  const names = useQuery<Readonly<Record<string, string>>, ApiError>({
    queryKey: ['audit-log-names', entry.id],
    queryFn: () => fetchAuditLogNames(entry.id),
    enabled: mentionsIdentifiers(entry),
  });

  const reading = readAuditEntry(entry, {
    t,
    language: i18n.language,
    places,
    names: names.data ?? {},
    menuName: (code) => {
      const item = menuItem(menu?.items ?? [], code);
      return item && labelFor(item, i18n.language);
    },
  });

  return (
    <div className="space-y-4">
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <Fact label={t('auditLog.when')}>
          <bdi>{localMoment(entry.occurredAtUtc)}</bdi>
        </Fact>
        <Fact label={t('auditLog.user')}>
          <bdi>{entry.userName}</bdi>
        </Fact>
        <Fact label={t('auditLog.action')}>
          <StatusBadge
            tone={ACTION_TONES[entry.action] ?? 'neutral'}
            label={t(`auditLog.actions.${entry.action}`, { defaultValue: entry.action })}
          />
        </Fact>
      </dl>

      {names.isError && (
        <Alert tone="error">{names.error.detail || names.error.code}</Alert>
      )}

      {whole ? (
        <Recorded entry={entry} />
      ) : names.isLoading ? (
        <Spinner />
      ) : (
        <Reading reading={reading} />
      )}

      <label className="field-check">
        <input
          type="checkbox"
          checked={whole}
          onChange={(event) => setWhole(event.target.checked)}
        />
        {t('auditLog.showAll')}
      </label>
    </div>
  );
}

function menuItem(items: readonly MenuEntry[], code: string): MenuEntry | undefined {
  for (const item of items) {
    const found = item.code === code ? item : menuItem(item.children, code);
    if (found) return found;
  }

  return undefined;
}

function Fact({
  label,
  wide = false,
  children,
}: {
  readonly label: string;
  readonly wide?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className={clsx('min-w-0', wide && 'col-span-full')}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-ink">{children}</dd>
    </div>
  );
}

function Reading({ reading }: { readonly reading: AuditReading }): React.JSX.Element {
  const { t } = useTranslation();
  const { single, fields, tables, cutShort } = reading;

  if (cutShort || (fields.length === 0 && tables.length === 0)) {
    return (
      <p className="text-sm text-ink-muted">
        {t(cutShort ? 'auditLog.settingsUnknown' : 'auditLog.nothing')}
      </p>
    );
  }

  return (
    <>
      {fields.length > 0 &&
        (single ? (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {fields.map((field) => {
              const text = field.after || field.before;
              return (
                <Fact key={field.key} label={field.label} wide={text.length > LONG_TEXT}>
                  <bdi>{text}</bdi>
                </Fact>
              );
            })}
          </dl>
        ) : (
          <Frame>
            <thead className="bg-surface-2 text-[13px] text-ink-muted">
              <tr>
                <Heading>{t('auditLog.field')}</Heading>
                <Heading>{t('auditLog.before')}</Heading>
                <Heading>{t('auditLog.after')}</Heading>
              </tr>
            </thead>
            <tbody>
              {fields.map((field) => (
                <tr key={field.key} className="border-t border-line align-top">
                  <td data-label={t('auditLog.field')} className="px-3 py-2 font-medium">
                    {field.label}
                  </td>
                  <td data-label={t('auditLog.before')} className="px-3 py-2">
                    <Text>{field.before}</Text>
                  </td>
                  <td data-label={t('auditLog.after')} className="px-3 py-2">
                    <Text>{field.after}</Text>
                  </td>
                </tr>
              ))}
            </tbody>
          </Frame>
        ))}

      {tables.map((table) => (
        <Lines key={table.key} table={table} single={single} />
      ))}
    </>
  );
}

/** The lines of a record. Where some changed, each says what became of it. */
function Lines({
  table,
  single,
}: {
  readonly table: AuditTable;
  readonly single: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-ink">{table.title}</h3>
      <Frame>
        <thead className="bg-surface-2 text-[13px] text-ink-muted">
          <tr>
            {!single && <Heading>{t('auditLog.change')}</Heading>}
            {table.columns.map((column) => (
              <Heading key={column.key} numeric={column.numeric}>
                {column.label}
              </Heading>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.lines.map((line) => (
            <tr key={line.key} className="border-t border-line align-top">
              {!single && (
                <td data-label={t('auditLog.change')} className="px-3 py-2">
                  <span>
                    <StatusBadge
                      tone={LINE_TONES[line.change]}
                      label={t(`auditLog.${line.change}`)}
                    />
                  </span>
                </td>
              )}
              {table.columns.map((column, index) => (
                <td
                  key={column.key}
                  data-label={column.label}
                  className={clsx('px-3 py-2', column.numeric && 'text-end tabular-nums')}
                >
                  <Cell line={line} index={index} numeric={column.numeric} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Frame>
    </section>
  );
}

function Cell({
  line,
  index,
  numeric,
}: {
  readonly line: AuditLine;
  readonly index: number;
  readonly numeric: boolean;
}): React.JSX.Element {
  const { before = '', after = '' } = line.cells[index] ?? {};

  if (line.change !== 'changed' || before === after)
    return <Text>{after || before}</Text>;

  return (
    <span className={clsx('flex flex-wrap gap-x-2', numeric && 'justify-end')}>
      {before && (
        <del className="text-ink-muted">
          <bdi>{before}</bdi>
        </del>
      )}
      <ins className="font-medium no-underline">
        <Text>{after}</Text>
      </ins>
    </span>
  );
}

/** What the database wrote down, by its own names: identifiers, and lists as they were kept. */
function Recorded({ entry }: { readonly entry: AuditLogEntry }): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-muted">
        {t('auditLog.recordId')}:{' '}
        <bdi className="font-mono break-all">{entry.recordId}</bdi>
      </p>
      <Frame>
        <thead className="bg-surface-2 text-[13px] text-ink-muted">
          <tr>
            <Heading>{t('auditLog.field')}</Heading>
            <Heading>{t('auditLog.before')}</Heading>
            <Heading>{t('auditLog.after')}</Heading>
          </tr>
        </thead>
        <tbody>
          {auditChanges(entry).map((change) => (
            <tr key={change.field} className="border-t border-line align-top">
              <td data-label={t('auditLog.field')} className="px-3 py-2 font-medium">
                <bdi className="break-all">{change.field}</bdi>
              </td>
              <td data-label={t('auditLog.before')} className="px-3 py-2">
                <RecordedValue value={change.before} />
              </td>
              <td data-label={t('auditLog.after')} className="px-3 py-2">
                <RecordedValue value={change.after} />
              </td>
            </tr>
          ))}
        </tbody>
      </Frame>
    </div>
  );
}

function RecordedValue({ value }: { readonly value: unknown }): React.JSX.Element {
  if (value === undefined) return <Text>{''}</Text>;
  if (value === null) return <span className="text-ink-muted italic">null</span>;

  return typeof value === 'object' ? (
    <pre
      dir="ltr"
      className="max-h-64 overflow-auto rounded-md bg-surface-3 p-2 text-xs whitespace-pre-wrap"
    >
      {JSON.stringify(value, null, 2)}
    </pre>
  ) : (
    <bdi className="break-words">{String(value)}</bdi>
  );
}

function Frame({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="overflow-x-auto sm:rounded-xl sm:border sm:border-line">
      <table className="line-table">{children}</table>
    </div>
  );
}

function Heading({
  numeric = false,
  children,
}: {
  readonly numeric?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <th className={clsx('px-3 py-2 font-semibold', numeric ? 'text-end' : 'text-start')}>
      {children}
    </th>
  );
}

/** A value on its own reading direction, or a dash where there was none. */
function Text({ children }: { readonly children: string }): React.JSX.Element {
  return children === '' ? (
    <span className="text-ink-muted">—</span>
  ) : (
    <bdi className="break-words">{children}</bdi>
  );
}
