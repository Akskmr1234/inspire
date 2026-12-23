import { useTranslation } from 'react-i18next';
import { SelectField } from '@/components/Form';
import { EntrySide } from '@/lib/ledgers';

/**
 * Which side an account opened on, beside what it opened with. A customer usually opened
 * owing and a supplier owed; one who had been paid in advance is on the other side.
 */
export function OpeningSideField({
  value,
  onChange,
}: {
  readonly value: number;
  readonly onChange: (side: number) => void;
}): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <SelectField<number>
      label={t('ledgerMaster.openingSide')}
      value={value}
      onChange={onChange}
      options={[
        { value: EntrySide.debit, label: t('reports.debit') },
        { value: EntrySide.credit, label: t('reports.credit') },
      ]}
    />
  );
}
