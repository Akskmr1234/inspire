import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  chooseFirm,
  currentBranchId,
  currentFirmId,
  sessionFirmIds,
  type ApiError,
} from '@/lib/api';
import type { BranchSummary } from '@/lib/branches';
import { listMyFirms, type FirmSummary } from '@/lib/firms';
import { useSessionGrants } from '@/lib/useSessionGrants';
import { settleSettings } from '@/stores/settings';

/**
 * The firm the session works in, in the top bar, for someone who may work in more
 * than one. Nothing at all for everybody else.
 *
 * Switching firm moves to one of its branches as well - its head office where the
 * user may work there - and reloads: a firm is a set of books of its own, and nothing
 * on the screen carries over from the last one.
 */
export function FirmSwitcher({
  wide = false,
}: {
  /** Full width with its label showing, as the phone's workplace panel lays it out. */
  readonly wide?: boolean;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const usable = useSwitchableFirms();

  if (usable.length < 2) return null;

  return (
    <label className={wide ? 'field' : 'flex min-w-0 items-center'}>
      <span className={wide ? 'field-label' : 'sr-only'}>{t('firms.switch')}</span>
      <select
        value={currentFirmId() ?? ''}
        title={t('firms.switch')}
        onChange={(event) => {
          const firm = usable.find(
            (candidate) => candidate.firmId === event.target.value,
          );
          if (!firm) return;
          // A setting changed a moment ago is still this firm's to keep.
          void settleSettings().then(() => {
            chooseFirm(firm.firmId, firm.branches[0]?.branchId ?? null);
            window.location.reload();
          });
        }}
        className={
          wide
            ? 'field-input w-full'
            : // As much of a long name as the bar can spare: 10rem on a small laptop's,
              // all of 12rem from about 74rem.
              'field-input-sm max-w-[clamp(10rem,45cqi-21.5rem,12rem)] truncate py-1 text-xs font-semibold'
        }
      >
        {usable.map((firm) => (
          <option key={firm.firmId} value={firm.firmId}>
            {firm.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The firms the session may switch between: those it carries, as the server accepts
 * no other. One granted since sign-in renews the session first, and is offered once it
 * has.
 */
export function useSwitchableFirms(): readonly FirmSummary[] {
  const firms = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['my-firms'],
    queryFn: listMyFirms,
    staleTime: 5 * 60_000,
  });
  const granted = useSessionGrants(
    firms.data?.map((firm) => firm.firmId),
    sessionFirmIds,
  );

  return (firms.data ?? []).filter((firm) => granted.includes(firm.firmId));
}

/**
 * The firm and branch the session works in, by name, from the same list the firm picker
 * reads - for the top of the menu. Nothing until that list has come back.
 */
export function useCurrentWorkplace(): {
  readonly firm: FirmSummary | null;
  readonly branch: BranchSummary | null;
} {
  const firms = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['my-firms'],
    queryFn: listMyFirms,
    staleTime: 5 * 60_000,
  });
  const firmId = currentFirmId();
  const branchId = currentBranchId();
  const firm = firms.data?.find((candidate) => candidate.firmId === firmId) ?? null;
  const branch =
    firm?.branches.find((candidate) => candidate.branchId === branchId) ?? null;

  return { firm, branch };
}
