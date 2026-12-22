import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { IconPlus } from '@/components/icons';
import { Modal, ModalButton } from '@/components/Modal';
import { CheckField, SelectField, TextField } from '@/components/Form';
import { ActiveBadge } from '@/components/StatusBadge';
import {
  CopyMastersFields,
  describeCopy,
  type MasterCopyChoice,
} from '@/components/settings/CopyMastersFields';
import { SettingsCard } from '@/components/settings/SettingsSections';
import { ApiError, currentFirmId } from '@/lib/api';
import {
  copyMasters,
  createFirm,
  FirmStorage,
  listFirms,
  updateFirm,
  withNeeds,
  type CopyMastersResult,
  type FirmSummary,
} from '@/lib/firms';
import { currencyOptions } from '@/lib/currencies';
import { useSession } from '@/stores/session';

/**
 * The tenant's firms: adding one, correcting one, and putting one away.
 *
 * A firm keeps books of its own, so a new one starts the way the first did - a head
 * office, a chart of accounts, an open year - and whoever adds it may work in it at once.
 * Who else may is set on the users screen, branch by branch.
 */
export function FirmSettings(): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const can = useSession((state) => state.can);
  // Adding a firm is the company's decision: a Firm Administrator manages their own firms,
  // and the server refuses them a new one. Only a role that grants everything holds '*'.
  const companyAdministrator = useSession((state) => state.permissions.has('*'));
  const [editing, setEditing] = useState<FirmSummary | 'new' | null>(null);
  const [copyingInto, setCopyingInto] = useState<FirmSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const current = currentFirmId();

  const firms = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['platform-firms'],
    queryFn: listFirms,
  });

  const currency =
    firms.data?.find((firm) => firm.firmId === current)?.baseCurrency ??
    firms.data?.[0]?.baseCurrency ??
    '';

  return (
    <div className="grid grid-cols-1 gap-4">
      <SettingsCard title={t('firms.title')} right={null} wide>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-ink-muted">{t('firms.hint')}</p>
          {companyAdministrator && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => setEditing('new')}
            >
              <IconPlus className="size-3.5" />
              {t('firms.add')}
            </button>
          )}
        </div>

        {notice && <p className="alert-success">{notice}</p>}
        {warning && <p className="alert-warn">{warning}</p>}
        {firms.isError && (
          <p role="alert" className="alert-error">
            {firms.error.detail || firms.error.code}
          </p>
        )}

        {firms.isPending ? (
          <p className="text-xs text-ink-muted">{t('common.loading')}</p>
        ) : (
          <div className="table-wrap">
            <table className="table text-sm">
              <thead>
                <tr>
                  <th className="text-start">{t('firms.code')}</th>
                  <th className="text-start">{t('firms.name')}</th>
                  <th className="text-start">{t('firms.currency')}</th>
                  <th className="text-start">{t('firms.branches')}</th>
                  <th className="text-end">{t('branches.users')}</th>
                  <th className="text-start">{t('branches.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(firms.data ?? []).map((firm) => (
                  <tr key={firm.firmId}>
                    <td className="font-mono text-xs">{firm.code}</td>
                    <td>
                      <span className="font-medium text-ink">{firm.name}</span>
                      {firm.firmId === current && (
                        <span className="ms-2 rounded bg-brand-500/10 px-1.5 py-0.5 text-[11px] font-medium text-brand-700 dark:text-brand-300">
                          {t('firms.current')}
                        </span>
                      )}
                      {firm.taxRegistrationNumber && (
                        <span className="block text-xs text-ink-muted">
                          {firm.taxRegistrationNumber}
                        </span>
                      )}
                    </td>
                    <td className="font-mono text-xs">{firm.baseCurrency}</td>
                    <td className="text-ink-muted">
                      {firm.branches.map((branch) => branch.name).join(', ')}
                    </td>
                    <td className="text-end tabular-nums">{firm.userCount}</td>
                    <td>
                      <ActiveBadge isActive={firm.isActive} />
                    </td>
                    <td className="text-end whitespace-nowrap">
                      {companyAdministrator && (firms.data?.length ?? 0) > 1 && (
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => setCopyingInto(firm)}
                        >
                          {t('firms.copyAction')}
                        </button>
                      )}
                      {can('platform:firm:edit') && (
                        <button
                          type="button"
                          className="btn-ghost btn-xs"
                          onClick={() => setEditing(firm)}
                        >
                          {t('common.edit')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsCard>

      {editing && (
        <FirmDialog
          firm={editing === 'new' ? null : editing}
          firms={firms.data ?? []}
          currency={currency}
          isCurrent={editing !== 'new' && editing.firmId === current}
          onClose={() => setEditing(null)}
          onSaved={({ saved, copy, copyError }, created) => {
            setEditing(null);
            setNotice(
              [
                t(created ? 'firms.createdNotice' : 'firms.updatedNotice', {
                  name: saved.name,
                }),
                copy ? describeCopy(t, saved.name, copy) : null,
              ]
                .filter(Boolean)
                .join(' '),
            );
            setWarning(
              copyError
                ? t('firms.copyFailed', { name: saved.name, error: copyError })
                : null,
            );
            void queryClient.invalidateQueries({ queryKey: ['platform-firms'] });
            void queryClient.invalidateQueries({ queryKey: ['my-firms'] });
          }}
        />
      )}

      {copyingInto && (
        <CopyMastersDialog
          firm={copyingInto}
          firms={firms.data ?? []}
          onClose={() => setCopyingInto(null)}
          onCopied={(result) => {
            setCopyingInto(null);
            setWarning(null);
            setNotice(describeCopy(t, copyingInto.name, result));
            // Copied into the firm in session, every list of its masters is out of date.
            if (copyingInto.firmId === current) void queryClient.invalidateQueries();
          }}
        />
      )}
    </div>
  );
}

/** What adding or saving a firm came to, with the masters copied into a new one. */
interface FirmSaved {
  readonly saved: FirmSummary;
  readonly copy?: CopyMastersResult;
  /** Why the masters could not be copied, the firm itself having been added. */
  readonly copyError?: string;
}

function errorText(cause: unknown): string {
  if (cause instanceof ApiError) return cause.detail || cause.code;
  return cause instanceof Error ? cause.message : String(cause);
}

/** Copying masters into a firm already made: to try again, or to bring more over later. */
function CopyMastersDialog({
  firm,
  firms,
  onClose,
  onCopied,
}: {
  readonly firm: FirmSummary;
  readonly firms: readonly FirmSummary[];
  readonly onClose: () => void;
  readonly onCopied: (result: CopyMastersResult) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const others = firms.filter((candidate) => candidate.firmId !== firm.firmId);
  const [choice, setChoice] = useState<MasterCopyChoice>({
    fromFirmId: others[0]?.firmId ?? '',
    chosen: [],
  });

  const copy = useMutation<CopyMastersResult, ApiError>({
    mutationFn: () =>
      copyMasters(firm.firmId, {
        fromFirmId: choice.fromFirmId,
        masters: withNeeds(choice.chosen),
      }),
    onSuccess: onCopied,
  });

  return (
    <Modal
      title={t('firms.copyIntoTitle', { name: firm.name })}
      size="form"
      onClose={onClose}
    >
      <CopyMastersFields
        value={choice}
        onChange={setChoice}
        firms={others}
        currency={firm.baseCurrency}
        disabled={copy.isPending}
      />

      {copy.isError && (
        <p role="alert" className="alert-error">
          {errorText(copy.error)}
        </p>
      )}

      <div className="form-actions">
        <ModalButton onClick={onClose}>{t('common.cancel')}</ModalButton>
        <ModalButton
          primary
          disabled={
            copy.isPending || choice.fromFirmId === '' || choice.chosen.length === 0
          }
          onClick={() => copy.mutate()}
        >
          {copy.isPending ? t('firms.copying') : t('firms.copyButton')}
        </ModalButton>
      </div>
    </Modal>
  );
}

function FirmDialog({
  firm,
  firms,
  currency: defaultCurrency,
  isCurrent,
  onClose,
  onSaved,
}: {
  readonly firm: FirmSummary | null;
  /** The company's firms, a new one's masters may be copied from. */
  readonly firms: readonly FirmSummary[];
  /** The currency a new firm starts with: the one in session's. */
  readonly currency: string;
  /** The firm in session, which cannot be put away from under it. */
  readonly isCurrent: boolean;
  readonly onClose: () => void;
  readonly onSaved: (outcome: FirmSaved, created: boolean) => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState(firm?.code ?? '');
  const [name, setName] = useState(firm?.name ?? '');
  const [nameArabic, setNameArabic] = useState(firm?.nameArabic ?? '');
  const [currency, setCurrency] = useState(firm?.baseCurrency ?? defaultCurrency);
  const [taxNumber, setTaxNumber] = useState(firm?.taxRegistrationNumber ?? '');
  const [active, setActive] = useState(firm?.isActive ?? true);
  const [storage, setStorage] = useState<FirmStorage>(FirmStorage.schema);
  const [copyChoice, setCopyChoice] = useState<MasterCopyChoice>({
    fromFirmId: '',
    chosen: [],
  });
  const copying = copyChoice.fromFirmId !== '';
  const currencies = useMemo(
    () => currencyOptions(i18n.language, currency),
    [i18n.language, currency],
  );

  const save = useMutation<FirmSaved, ApiError>({
    mutationFn: async () => {
      const body = {
        code: code.trim(),
        name: name.trim(),
        nameArabic: nameArabic.trim() || null,
        baseCurrency: currency.trim().toUpperCase(),
        taxRegistrationNumber: taxNumber.trim() || null,
        isActive: active,
      };

      if (firm) return { saved: await updateFirm(firm.firmId, body) };

      const saved = await createFirm({ ...body, storage });
      if (!copying) return { saved };

      // The firm is made either way: masters that could not be copied are said so, to be
      // copied again from its row, rather than leaving the form as though nothing happened.
      try {
        const copy = await copyMasters(saved.firmId, {
          fromFirmId: copyChoice.fromFirmId,
          masters: withNeeds(copyChoice.chosen),
        });
        return { saved, copy };
      } catch (cause) {
        return { saved, copyError: errorText(cause) };
      }
    },
    onSuccess: (outcome) => onSaved(outcome, firm === null),
  });

  return (
    <Modal
      title={firm ? t('firms.editTitle', { name: firm.name }) : t('firms.add')}
      size="form"
      onClose={onClose}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label={t('firms.code')}
          value={code}
          onChange={setCode}
          disabled={firm !== null}
          required
          maxLength={20}
        />
        <TextField
          label={t('firms.name')}
          value={name}
          onChange={setName}
          required
          maxLength={200}
        />
        <TextField
          label={t('firms.nameArabic')}
          value={nameArabic}
          onChange={setNameArabic}
          dir="rtl"
          maxLength={200}
        />
        <SelectField
          label={t('firms.currency')}
          value={currency}
          onChange={setCurrency}
          options={currencies}
          disabled={firm !== null}
          required
          hint={t('firms.fixedHint')}
        />
        <TextField
          label={t('firms.taxNumber')}
          value={taxNumber}
          onChange={setTaxNumber}
          maxLength={30}
          className="sm:col-span-2"
        />
        {!firm && (
          <SelectField<FirmStorage>
            label={t('firms.storage')}
            value={storage}
            onChange={setStorage}
            options={[
              { value: FirmStorage.schema, label: t('firms.storageSchema') },
              { value: FirmStorage.database, label: t('firms.storageDatabase') },
              { value: FirmStorage.shared, label: t('firms.storageShared') },
            ]}
            hint={t('firms.storageHint')}
            className="sm:col-span-2"
          />
        )}
      </div>

      {!firm && (
        <p className="text-xs text-ink-muted" role="status">
          {save.isPending ? t('firms.settingUp') : t('firms.setUpHint')}
        </p>
      )}

      {!firm && firms.length > 0 && (
        <div className="rounded-xl border border-line p-3">
          <CopyMastersFields
            value={copyChoice}
            onChange={setCopyChoice}
            firms={firms}
            currency={currency}
            optional
            disabled={save.isPending}
          />
        </div>
      )}

      {!isCurrent && (
        <CheckField label={t('branches.active')} checked={active} onChange={setActive} />
      )}

      {save.isError && (
        <p role="alert" className="alert-error">
          {save.error.detail || save.error.code}
        </p>
      )}

      <div className="form-actions">
        <ModalButton onClick={onClose}>{t('common.cancel')}</ModalButton>
        <ModalButton
          primary
          disabled={
            save.isPending ||
            code.trim() === '' ||
            name.trim() === '' ||
            currency.trim().length !== 3 ||
            (copying && copyChoice.chosen.length === 0)
          }
          onClick={() => save.mutate()}
        >
          {save.isPending ? t('common.saving') : t('common.save')}
        </ModalButton>
      </div>
    </Modal>
  );
}
