import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SelectField } from '@/components/Form';
import { seesWholeFirm, sessionBranchIds, type ApiError } from '@/lib/api';
import { listBranches, listMyBranches, type BranchSummary } from '@/lib/branches';
import { useSession } from '@/stores/session';

/**
 * The branch a warehouse belongs to, or every branch for one they all share. What a
 * branch's warehouse holds, and the documents made in it, are that branch's to see.
 *
 * Somebody who works in only some of the branches adds a warehouse to one of theirs.
 * Moving one between branches is for those who see the whole firm.
 */
export function WarehouseBranchField({
  value,
  onChange,
  branchName = null,
  existing = false,
}: {
  /** The branch's identifier; empty for a warehouse every branch shares. */
  readonly value: string;
  readonly onChange: (branchId: string) => void;
  /** What the warehouse's branch is called, for one that is no longer offered. */
  readonly branchName?: string | null;
  /** A warehouse already made, rather than one being added. */
  readonly existing?: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const can = useSession((state) => state.can);
  const whole = seesWholeFirm();
  const every = whole && (can('platform:branch:view') || can('platform:user:view'));

  const { data } = useQuery<readonly BranchSummary[], ApiError>({
    queryKey: every ? ['platform-branches'] : ['my-branches'],
    queryFn: every ? listBranches : listMyBranches,
    staleTime: 5 * 60_000,
  });

  const mine = sessionBranchIds();
  const offered = (data ?? []).filter(
    (branch) => branch.isActive && (whole || mine.includes(branch.branchId)),
  );

  // A firm of one branch has nothing to choose between.
  if (whole && value === '' && offered.length < 2) return null;

  const options = offered.map((branch) => ({
    value: branch.branchId,
    label: branch.name,
  }));

  if (value !== '' && !options.some((option) => option.value === value)) {
    options.unshift({ value, label: branchName ?? '' });
  }

  if (whole || value === '') {
    options.unshift({ value: '', label: t('warehouses.central') });
  }

  return (
    <SelectField
      label={t('warehouses.branch')}
      value={value}
      onChange={onChange}
      disabled={existing && !whole}
      options={options}
    />
  );
}
