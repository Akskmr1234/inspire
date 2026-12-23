import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ACTION_TONES, AuditEntryDetail } from '@/components/AuditEntryDetail';
import { DataGrid, type GridColumn } from '@/components/DataGrid';
import { Modal } from '@/components/Modal';
import { ReportFrame } from '@/components/ReportFrame';
import { SearchSelect } from '@/components/SearchSelect';
import { StatusBadge } from '@/components/StatusBadge';
import type { ApiError } from '@/lib/api';
import { auditRecordName, auditSummary } from '@/lib/auditDetail';
import {
  auditModuleName,
  fetchAuditLogFilters,
  listAuditLog,
  type AuditLogEntry,
  type AuditLogFilters,
  type AuditLogPage,
} from '@/lib/auditLog';
import { Alert, Labelled } from '@/pages/StockOperationsPage';
import { localMoment } from '@/lib/dates';

const PAGE_SIZE = 50;

const ACTIONS = ['Create', 'Update', 'Delete'] as const;

/** How many of the fields an entry changed are named in the list; the rest are counted. */
const NAMED_CHANGES = 3;

/**
 * The audit trail: every master and transaction created, changed or deleted, by whom and
 * when, with what it said before and after. Read-only - nothing here, or anywhere, changes
 * an entry once it is written.
 */
export function AuditLogPage(): React.JSX.Element {
  const { t } = useTranslation();

  const [module, setModule] = useState('');
  const [userId, setUserId] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AuditLogEntry | null>(null);

  const filters = useQuery<AuditLogFilters, ApiError>({
    queryKey: ['audit-log-filters'],
    queryFn: fetchAuditLogFilters,
    staleTime: 60 * 1000,
  });

  const query = useQuery<AuditLogPage, ApiError>({
    queryKey: ['audit-log', module, userId, action, from, to, search, page],
    queryFn: () =>
      listAuditLog({
        module,
        userId,
        action,
        from,
        to,
        search,
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });

  // A new filter starts the list again from its first page.
  const filtered =
    <TValue,>(set: (value: TValue) => void) =>
    (value: TValue): void => {
      set(value);
      setPage(1);
    };

  const actionLabel = (value: string): string => t(`auditLog.actions.${value}`, value);
  const moduleLabel = (value: string): string => auditModuleName(value, t);
  // Worked out once for the page: an import's entry can hold hundreds of lines, and the
  // list asks for its cells again at every turn.
  const changes = useMemo(
    () =>
      new Map(
        (query.data?.items ?? []).map((entry) => {
          const changed = auditSummary(entry, t);
          const more = changed.length - NAMED_CHANGES;

          return [
            entry.id,
            [
              ...changed.slice(0, NAMED_CHANGES),
              ...(more > 0 ? [t('auditLog.more', { count: more })] : []),
            ].join(', '),
          ];
        }),
      ),
    [query.data, t],
  );
  const titleOf = (entry: AuditLogEntry): string => {
    const record = auditRecordName(entry, t);
    const module = moduleLabel(entry.module);

    return record ? t('auditLog.entryTitle', { module, record }) : module;
  };

  const columns: readonly GridColumn<AuditLogEntry>[] = [
    {
      key: 'when',
      header: t('auditLog.when'),
      value: (row) => localMoment(row.occurredAtUtc),
      render: (row) => (
        <button
          type="button"
          onClick={() => setOpen(row)}
          className="cell-link font-mono text-xs"
        >
          {localMoment(row.occurredAtUtc)}
        </button>
      ),
    },
    { key: 'user', header: t('auditLog.user'), value: (row) => row.userName },
    {
      key: 'module',
      header: t('auditLog.module'),
      value: (row) => moduleLabel(row.module),
    },
    {
      key: 'action',
      header: t('auditLog.action'),
      value: (row) => actionLabel(row.action),
      render: (row) => (
        <StatusBadge
          tone={ACTION_TONES[row.action] ?? 'neutral'}
          label={actionLabel(row.action)}
        />
      ),
    },
    {
      key: 'record',
      header: t('auditLog.record'),
      value: (row) => auditRecordName(row, t),
      wide: true,
    },
    {
      key: 'changes',
      header: t('auditLog.what'),
      value: (row) => changes.get(row.id) ?? '',
      wide: true,
    },
  ];

  const controls = (
    <div className="filter-grid">
      <Labelled label={t('auditLog.search')}>
        <input
          type="search"
          value={search}
          onChange={(event) => filtered(setSearch)(event.target.value)}
          placeholder={t('auditLog.searchHint')}
          className="field-input"
        />
      </Labelled>
      <Labelled label={t('auditLog.module')}>
        <SearchSelect
          value={module}
          onChange={filtered(setModule)}
          clearable
          label={t('auditLog.module')}
          placeholder={t('auditLog.allModules')}
          options={(filters.data?.modules ?? []).map((name) => ({
            value: name,
            label: moduleLabel(name),
          }))}
        />
      </Labelled>
      <Labelled label={t('auditLog.user')}>
        <SearchSelect
          value={userId}
          onChange={filtered(setUserId)}
          clearable
          label={t('auditLog.user')}
          placeholder={t('auditLog.allUsers')}
          options={(filters.data?.users ?? []).map((user) => ({
            value: user.userId,
            label: user.userName,
          }))}
        />
      </Labelled>
      <Labelled label={t('auditLog.action')}>
        <SearchSelect
          value={action}
          onChange={filtered(setAction)}
          clearable
          label={t('auditLog.action')}
          placeholder={t('auditLog.allActions')}
          options={ACTIONS.map((value) => ({ value, label: actionLabel(value) }))}
        />
      </Labelled>
      <Labelled label={t('reports.from')}>
        <input
          type="date"
          value={from}
          onChange={(event) => filtered(setFrom)(event.target.value)}
          className="field-input"
        />
      </Labelled>
      <Labelled label={t('reports.to')}>
        <input
          type="date"
          value={to}
          onChange={(event) => filtered(setTo)(event.target.value)}
          className="field-input"
        />
      </Labelled>
    </div>
  );

  return (
    <>
      <ReportFrame
        title={t('nav.auditLog')}
        controls={controls}
        query={query}
        banner={
          filters.data && !filters.data.isSeparateDatabase ? (
            <Alert tone="error">{t('auditLog.sharedDatabase')}</Alert>
          ) : undefined
        }
      >
        {(data) => (
          <DataGrid
            gridKey="audit-log"
            rows={data.items}
            columns={columns}
            rowKey={(row) => row.id}
            emptyMessage={t('auditLog.none')}
            paging={{
              page: data.page,
              pageSize: data.pageSize,
              totalCount: data.totalCount,
              totalPages: Math.max(1, Math.ceil(data.totalCount / data.pageSize)),
              onPageChange: setPage,
            }}
          />
        )}
      </ReportFrame>

      {open && (
        <Modal title={titleOf(open)} size="wide" onClose={() => setOpen(null)}>
          <AuditEntryDetail entry={open} />
        </Modal>
      )}
    </>
  );
}
