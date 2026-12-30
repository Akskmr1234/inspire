import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMasterCursor } from '@/stores/settings';
import { MasterFrame, RowAction } from '@/components/MasterFrame';
import { EditNamedMaster } from '@/components/EditNamedMaster';
import { ArabicNameField } from '@/components/ArabicNameField';
import { TextField } from '@/components/Form';
import type { GridColumn } from '@/components/DataGrid';
import { ActiveBadge } from '@/components/StatusBadge';
import { WarehouseBranchField } from '@/components/WarehouseBranchField';
import { currentBranchId, seesWholeFirm } from '@/lib/api';
import {
  createMaster,
  listMaster,
  setDefaultWarehouse,
  setMasterActive,
  type WarehouseSummary,
} from '@/lib/inventory';
import { collect, maxLength, required, useValidation } from '@/lib/validation';

/**
 * Warehouses, called godowns in the reference application and stock locations in the
 * interface.
 *
 * Exactly one is the default, and it is what every new document fills its location in
 * with. Promoting another demotes the current one in the same breath — the database
 * permits only one, so the two halves cannot be separated.
 */
export function WarehousesPage(): React.JSX.Element {
  const { t } = useTranslation();

  const columns = (
    run: (action: () => Promise<void>) => void,
    busy: boolean,
    edit: (row: WarehouseSummary) => void,
  ): readonly GridColumn<WarehouseSummary>[] => [
    { key: 'code', header: t('masters.code'), value: (row) => row.code },
    { key: 'name', header: t('masters.name'), value: (row) => row.name },
    {
      key: 'nameArabic',
      header: t('masters.nameArabic'),
      value: (row) => row.nameArabic ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'branch',
      header: t('warehouses.branch'),
      // A warehouse every branch shares is an ordinary arrangement, so it says so rather
      // than being left blank.
      value: (row) => row.branchName ?? t('warehouses.central'),
    },
    {
      key: 'address',
      header: t('warehouses.address'),
      value: (row) => row.address ?? '',
      hiddenByDefault: true,
    },
    {
      key: 'default',
      header: t('warehouses.default'),
      value: (row) => (row.isDefault ? t('common.yes') : ''),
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
        <div className="flex justify-end gap-1 max-sm:flex-wrap">
          <RowAction label={t('common.edit')} disabled={busy} onClick={() => edit(row)} />
          {/* Offering "make default" on the one that already is, or on a withdrawn
              one the server would refuse, would be offering an action that fails. The
              default is every branch's, so it is for those who see them all. */}
          {!row.isDefault && row.isActive && seesWholeFirm() && (
            <RowAction
              label={t('warehouses.makeDefault')}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await setDefaultWarehouse(row.id);
                })
              }
            />
          )}
          <RowAction
            label={row.isActive ? t('masters.withdraw') : t('masters.restore')}
            tone={row.isActive ? 'danger' : 'neutral'}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await setMasterActive('Warehouse', row.id, !row.isActive);
              })
            }
          />
        </div>
      ),
    },
  ];

  return (
    <MasterFrame<WarehouseSummary>
      right="inventory:warehouse"
      title={t('nav.warehouses')}
      addTitle={t('masters.newWarehouse')}
      editTitle={t('masters.editWarehouse')}
      queryKey="warehouses"
      fetchRows={(includeInactive) =>
        listMaster<WarehouseSummary>('warehouses', includeInactive)
      }
      hideRow={(row) => row.isPrimary === true}
      columns={columns}
      rowKey={(row) => row.id}
      addForm={(run, busy) => <AddWarehouse run={run} busy={busy} />}
      editForm={(row, run, busy) => (
        <EditNamedMaster kind="Warehouse" record={row} run={run} busy={busy} />
      )}
    />
  );
}

function AddWarehouse({
  run,
  busy,
}: {
  readonly run: (action: () => Promise<void>) => void;
  readonly busy: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const cursor = useMasterCursor('warehouses');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [nameArabic, setNameArabic] = useState('');
  const [address, setAddress] = useState('');
  // For somebody held to some of the branches, the one they are in: a warehouse every
  // branch shares is not theirs to add.
  const [branchId, setBranchId] = useState(() =>
    seesWholeFirm() ? '' : (currentBranchId() ?? ''),
  );

  const { errors, submit } = useValidation<{ code: string; name: string }>((values) =>
    collect({
      code: maxLength(values.code, 20, t('categories.codeTooLong')),
      name:
        required(values.name, t('categories.nameRequired')) ??
        maxLength(values.name, 100, t('categories.nameTooLong')),
    }),
  );

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();

        if (!submit({ code, name })) {
          return;
        }

        run(async () => {
          await createMaster('warehouses', {
            code: code.trim() || null,
            name: name.trim(),
            nameArabic: nameArabic.trim() || null,
            address: address.trim() || null,
            branchId: branchId || null,
          });
        });
      }}
    >
      <div className="form-grid">
        <TextField
          label={t('masters.code')}
          autoFocus={cursor === 'code'}
          placeholder={t('masters.codeAuto')}
          value={code}
          onChange={setCode}
          error={errors['code']}
        />
        <TextField
          label={t('masters.name')}
          autoFocus={cursor === 'name'}
          required
          value={name}
          onChange={setName}
          error={errors['name']}
        />
        <ArabicNameField
          label={t('masters.nameArabic')}
          source={name}
          value={nameArabic}
          onChange={setNameArabic}
        />
        <TextField
          label={t('warehouses.address')}
          value={address}
          onChange={setAddress}
        />
        <WarehouseBranchField value={branchId} onChange={setBranchId} />
      </div>

      <div className="form-actions">
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? t('common.saving') : t('masters.add')}
        </button>
      </div>
    </form>
  );
}
