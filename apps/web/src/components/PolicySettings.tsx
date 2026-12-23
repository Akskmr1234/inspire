import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckField, SelectField } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import type { ApiError } from '@/lib/api';
import {
  changePolicies,
  CreditLimitPolicy,
  DEFAULT_POLICIES,
  getPolicies,
  NegativeStockPolicy,
  type FirmPolicies,
} from '@/lib/policies';
import { useSession } from '@/stores/session';

/**
 * The rules the server enforces, as one card.
 *
 * Unlike every other preference on the settings screen these are not the browser's to
 * keep: whether stock may go below zero or a credit limit blocks a sale decides what a
 * document is allowed to do, so they are saved to the server, which reads them when a
 * document posts. Each change is saved as it is made, like the rest of the screen.
 */
export function PolicySettings({
  only,
}: {
  /** The rules this card shows, where a tab of the settings screen shows some of them. */
  readonly only?: readonly (keyof FirmPolicies)[];
} = {}): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const editable = useSession((state) => state.can)('platform:setting:edit');

  const query = useQuery<FirmPolicies, ApiError>({
    queryKey: ['firm-policies'],
    queryFn: getPolicies,
  });

  const mutation = useMutation<FirmPolicies, ApiError, Partial<FirmPolicies>>({
    // One after another: sent together, two changes would each leave the other's out.
    scope: { id: 'firm-policies' },
    mutationFn: changePolicies,
    onSuccess: (saved) => queryClient.setQueryData(['firm-policies'], saved),
  });

  const policies: FirmPolicies = {
    ...(query.data ?? DEFAULT_POLICIES),
    ...(mutation.isPending ? mutation.variables : {}),
  };
  // Not while they are unread: what shows then is what a firm starts with, not its own.
  const disabled = !editable || query.data === undefined || mutation.isPending;

  const change = (patch: Partial<FirmPolicies>): void => mutation.mutate(patch);
  const shows = (rule: keyof FirmPolicies): boolean =>
    only === undefined || only.includes(rule);

  return (
    <div className="space-y-3">
      {!editable && <p className="text-xs text-ink-muted">{t('policies.readOnly')}</p>}
      {query.isError && <LoadFailed query={query} />}
      {mutation.isError && (
        <p className="alert-warn text-sm">
          {mutation.error.detail || mutation.error.code}
        </p>
      )}

      {shows('negativeStock') && (
        <SelectField
          label={t('policies.negativeStock')}
          hint={t('policies.negativeStockHint')}
          value={policies.negativeStock}
          disabled={disabled}
          onChange={(negativeStock) => change({ negativeStock })}
          options={[
            { value: NegativeStockPolicy.block, label: t('policies.block') },
            { value: NegativeStockPolicy.warn, label: t('policies.warn') },
            { value: NegativeStockPolicy.allow, label: t('policies.ignore') },
          ]}
        />
      )}

      {shows('creditLimit') && (
        <SelectField
          label={t('policies.creditLimit')}
          hint={t('policies.creditLimitHint')}
          value={policies.creditLimit}
          disabled={disabled}
          onChange={(creditLimit) => change({ creditLimit })}
          options={[
            { value: CreditLimitPolicy.ignore, label: t('policies.ignore') },
            { value: CreditLimitPolicy.warn, label: t('policies.warn') },
            { value: CreditLimitPolicy.block, label: t('policies.block') },
          ]}
        />
      )}

      {shows('transfersRequireApproval') && (
        <>
          <CheckField
            label={t('policies.transfersRequireApproval')}
            checked={policies.transfersRequireApproval}
            disabled={disabled}
            onChange={(transfersRequireApproval) => change({ transfersRequireApproval })}
          />
        </>
      )}

      {shows('editsRequireApproval') && (
        <>
          <CheckField
            label={t('policies.editsRequireApproval')}
            checked={policies.editsRequireApproval}
            disabled={disabled}
            onChange={(editsRequireApproval) => change({ editsRequireApproval })}
          />
        </>
      )}
      {shows('purchasesUpdateProductRates') && (
        <>
          <CheckField
            label={t('policies.purchasesUpdateProductRates')}
            checked={policies.purchasesUpdateProductRates}
            disabled={disabled}
            onChange={(purchasesUpdateProductRates) =>
              change({ purchasesUpdateProductRates })
            }
          />
        </>
      )}
      {shows('allowZeroValueSales') && (
        <CheckField
          label={t('policies.allowZeroValueSales')}
          checked={policies.allowZeroValueSales}
          disabled={disabled}
          onChange={(allowZeroValueSales) => change({ allowZeroValueSales })}
        />
      )}
      {shows('batchManagement') && (
        <>
          <CheckField
            label={t('policies.batchManagement')}
            checked={policies.batchManagement}
            disabled={disabled}
            onChange={(batchManagement) => change({ batchManagement })}
          />
          <CheckField
            label={t('policies.autoBatchNumbers')}
            checked={policies.batchManagement && policies.autoBatchNumbers}
            disabled={disabled || !policies.batchManagement}
            onChange={(autoBatchNumbers) => change({ autoBatchNumbers })}
            className="ps-6"
          />
          <CheckField
            label={t('policies.batchExpiry')}
            checked={policies.batchManagement && policies.batchExpiry}
            disabled={disabled || !policies.batchManagement}
            onChange={(batchExpiry) => change({ batchExpiry })}
            className="ps-6"
          />
        </>
      )}
    </div>
  );
}
