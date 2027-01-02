import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  chooseBranch,
  currentBranchId,
  sessionBranchIds,
  type ApiError,
} from '@/lib/api';
import { listMyBranches, type BranchSummary } from '@/lib/branches';
import { useSessionGrants } from '@/lib/useSessionGrants';

/**
 * The branch the session works in, in the top bar, for someone who may work in more
 * than one. Nothing at all for everybody else.
 *
 * Switching reloads the screen: every figure on it - stock, numbering, the documents
 * listed - belongs to the branch, and a page half of one branch and half of another
 * would be worse than the second it takes to draw it again.
 */
export function BranchSwitcher({
  wide = false,
}: {
  /** Full width with its label showing, as the phone's workplace panel lays it out. */
  readonly wide?: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const usable = useSwitchableBranches();

  if (usable.length < 2) return null;

  const current = currentBranchId();

  return (
    <label className={wide ? 'field' : 'flex min-w-0 items-center'}>
      <span className={wide ? 'field-label' : 'sr-only'}>{t('branches.switch')}</span>
      <select
        value={current ?? ''}
        title={t('branches.switch')}
        onChange={(event) => {
          chooseBranch(event.target.value);
          window.location.reload();
        }}
        className={
          wide
            ? 'field-input w-full'
            : // As the firm's beside it, a little narrower.
              'field-input-sm max-w-[clamp(9.5rem,40cqi-18.5rem,11rem)] truncate py-1 text-xs font-medium'
        }
      >
        {usable.map((branch) => (
          <option key={branch.branchId} value={branch.branchId}>
            {branch.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The branches the session may switch between: those it carries, as the server
 * accepts no other. One granted since sign-in renews the session first, and is offered
 * once it has.
 */
export function useSwitchableBranches(): readonly BranchSummary[] {
  const branches = useQuery<readonly BranchSummary[], ApiError>({
    queryKey: ['my-branches'],
    queryFn: listMyBranches,
    staleTime: 5 * 60_000,
  });
  const granted = useSessionGrants(
    branches.data?.map((branch) => branch.branchId),
    sessionBranchIds,
  );

  return (branches.data ?? []).filter((branch) => granted.includes(branch.branchId));
}
