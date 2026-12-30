import { useQuery } from '@tanstack/react-query';
import {
  currentBranchId,
  currentFirmId,
  seesWholeFirm,
  sessionBranchIds,
  type ApiError,
} from '@/lib/api';
import type { BranchSummary } from '@/lib/branches';
import { listMyFirms, type FirmSummary } from '@/lib/firms';
import type { PrintCompany } from '@/lib/printing';
import { useSession } from '@/stores/session';

/** The firm in hand, with the branches the user may work in. */
export function useMyFirm(enabled = true): {
  /** Undefined until it has been read, or where it cannot be. */
  readonly firm: FirmSummary | undefined;
  readonly loading: boolean;
} {
  const { data, isPending } = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['my-firms'],
    queryFn: listMyFirms,
    staleTime: 5 * 60_000,
    enabled,
  });

  return {
    firm: data?.find((firm) => firm.firmId === currentFirmId()),
    loading: isPending,
  };
}

/**
 * The branch worked in, where there are others it could be told apart from; undefined in
 * a firm of one branch, and until it is known.
 */
export function useWorkingBranch(): BranchSummary | undefined {
  const { firm } = useMyFirm();

  if (!firm || (firm.branches.length < 2 && seesWholeFirm())) return undefined;

  const branchId = currentBranchId();
  return firm.branches.find((branch) => branch.branchId === branchId);
}

/**
 * The branches whose documents and figures somebody sees, by name; null where they see
 * every branch of the firm, or until the names are known.
 */
export function useBranchesSeen(): string | null {
  const mine = sessionBranchIds();
  const held = mine.length > 0 && !seesWholeFirm();
  const { firm } = useMyFirm(held);

  if (!held || !firm) return null;

  const names = firm.branches
    .filter((branch) => mine.includes(branch.branchId))
    .map((branch) => branch.name);

  return names.length > 0 ? names.join(', ') : null;
}

/**
 * The firm in hand as the head of a printed document names it: its name, logo and tax
 * number, with the address, phone and email of the branch worked in.
 */
export function useFirmDetails(): {
  readonly details: PrintCompany;
  readonly loading: boolean;
} {
  const { firm, loading } = useMyFirm();
  const logo = useSession((state) => state.logo);
  const branch =
    firm?.branches.find((entry) => entry.branchId === currentBranchId()) ??
    firm?.branches[0];

  return {
    details: {
      fromFirm: true,
      name: firm?.name ?? '',
      nameArabic: firm?.nameArabic ?? '',
      details: [branch?.address, branch?.phone, branch?.email]
        .map((line) => line?.trim() ?? '')
        .filter((line) => line !== '')
        .join('\n'),
      taxNumber: firm?.taxRegistrationNumber ?? '',
      logo: logo ?? '',
    },
    loading,
  };
}
