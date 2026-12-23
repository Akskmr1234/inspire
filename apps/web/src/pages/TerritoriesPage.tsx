import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { MasterFrame, RowAction } from '@/components/MasterFrame';
import { SelectField, TextField } from '@/components/Form';
import type { GridColumn } from '@/components/DataGrid';
import { ActiveBadge } from '@/components/StatusBadge';
import {
  createTerritory,
  listTerritories,
  setTerritoryActive,
  updateTerritory,
  TerritoryKind,
  type TerritorySummary,
} from '@/lib/places';
import type { ApiError } from '@/lib/api';
import { LedgerKind, listLedgers, type LedgerSummary } from '@/lib/ledgers';
import { collect, maxLength, required, useValidation } from '@/lib/validation';

/**
 * Areas and routes: the two ways a firm divides up where its customers are - the part of
 * town they are in, and the round a van calls on them on. One screen, a tab for each,
 * because they are the same short list of names kept for different questions.
 */
export function TerritoriesPage(): React.JSX.Element {
  const { t } = useTranslation();
  const [kind, setKind] = useState<number>(TerritoryKind.area);

  return (
    <div className="space-y-3">
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
        {[TerritoryKind.area, TerritoryKind.route].map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={kind === value}
            onClick={() => setKind(value)}
            className={clsx(
              '-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition',
              kind === value
                ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300'
                : 'border-transparent text-ink-muted hover:border-line-strong hover:text-ink',
            )}
          >
            {value === TerritoryKind.area ? t('places.areas') : t('places.routes')}
          </button>
        ))}
      </div>

      {/* Keyed so each tab keeps a list, and a layout, of its own. */}
      <Territories key={kind} kind={kind} />
    </div>
  );
}

function Territories({ kind }: { readonly kind: number }): React.JSX.Element {
  const { t } = useTranslation();
  const isArea = kind === TerritoryKind.area;

  const columns = (
    run: (action: () => Promise<void>) => void,
    busy: boolean,
    edit: (row: TerritorySummary) => void,
  ): readonly GridColumn<TerritorySummary>[] => [
    { key: 'name', header: t('masters.name'), value: (row) => row.name },
    {
      key: 'driver',
      header: t('places.driver'),
      value: (row) => row.driverName ?? '',
      render: (row) =>
        row.driverName ? (
          row.driverName
        ) : (
          <span className="text-ink-muted">{t('places.noDriver')}</span>
        ),
    },
    {
      key: 'status',
      header: t('masters.status'),
      value: (row) => (row.isActive ? t('masters.active') : t('masters.withdrawn')),
      render: (row) => <ActiveBadge isActive={row.isActive} />,
    },
    {
      key: 'actions',
      header: '',
      value: () => '',
      render: (row) => (
        <span className="inline-flex gap-1.5">
          <RowAction label={t('common.edit')} disabled={busy} onClick={() => edit(row)} />
          <RowAction
            label={row.isActive ? t('masters.withdraw') : t('masters.restore')}
            tone={row.isActive ? 'danger' : 'neutral'}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await setTerritoryActive(row.id, !row.isActive);
              })
            }
          />
        </span>
      ),
    },
  ];

  return (
    <MasterFrame<TerritorySummary>
      right="sales:customer"
      title={isArea ? t('places.areas') : t('places.routes')}
      addTitle={isArea ? t('places.newArea') : t('places.newRoute')}
      editTitle={isArea ? t('places.editArea') : t('places.editRoute')}
      queryKey="territories"
      queryArgs={[kind]}
      fetchRows={(includeInactive) => listTerritories(kind, includeInactive)}
      columns={columns}
      rowKey={(row) => row.id}
      addForm={(run, busy) => <TerritoryForm kind={kind} run={run} busy={busy} />}
      editForm={(row, run, busy) => (
        <TerritoryForm kind={kind} run={run} busy={busy} existing={row} />
      )}
    />
  );
}

function TerritoryForm({
  kind,
  run,
  busy,
  existing,
}: {
  readonly kind: number;
  readonly run: (action: () => Promise<void>) => void;
  readonly busy: boolean;
  readonly existing?: TerritorySummary;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState(existing?.name ?? '');
  const [driver, setDriver] = useState(existing?.driverLedgerId ?? '');

  // The firm's employees: a sale's driver is one of them, so a route's is too.
  const ledgers = useQuery<readonly LedgerSummary[], ApiError>({
    queryKey: ['ledgers'],
    queryFn: () => listLedgers(true),
    staleTime: 5 * 60 * 1000,
  });
  const drivers = useMemo(
    () => (ledgers.data ?? []).filter((ledger) => ledger.kind === LedgerKind.employee),
    [ledgers.data],
  );

  const { errors, submit } = useValidation<{ name: string }>((values) =>
    collect({
      name:
        required(values.name, t('places.nameRequired')) ??
        maxLength(values.name, 100, t('places.nameTooLong')),
    }),
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();

        if (!submit({ name })) return;

        run(async () => {
          if (existing) await updateTerritory(existing.id, name.trim(), driver || null);
          else await createTerritory(kind, name.trim(), driver || null);
        });
      }}
    >
      <TextField
        label={t('masters.name')}
        required
        autoFocus
        value={name}
        onChange={setName}
        error={errors['name']}
      />

      <SelectField<string>
        label={t('places.driver')}
        value={driver}
        onChange={setDriver}
        options={[
          { value: '', label: t('places.noDriver') },
          ...drivers.map((employee) => ({
            value: employee.ledgerId,
            label: `${employee.name} · ${employee.code}`,
          })),
          // One no longer offered - withdrawn since - stays shown as what it is set to.
          ...(existing?.driverLedgerId &&
          !drivers.some((employee) => employee.ledgerId === existing.driverLedgerId)
            ? [{ value: existing.driverLedgerId, label: existing.driverName ?? '' }]
            : []),
        ]}
        hint={t('places.driverHint')}
      />

      <div className="form-actions">
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? t('common.saving') : existing ? t('common.save') : t('masters.add')}
        </button>
      </div>
    </form>
  );
}
