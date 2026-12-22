import { useQuery } from '@tanstack/react-query';
import { currentBranchId, currentFirmId, type ApiError } from '@/lib/api';
import { listMyFirms, type FirmSummary } from '@/lib/firms';
import type { PrintCompany } from '@/lib/printing';
import { useSession } from '@/stores/session';

/** The firm in hand, with the branches the user may work in. */
export function useMyFirm(): {
  /** Undefined until it has been read, or where it cannot be. */
  readonly firm: FirmSummary | undefined;
  readonly loading: boolean;
} {
  const { data, isPending } = useQuery<readonly FirmSummary[], ApiError>({
    queryKey: ['my-firms'],
    queryFn: listMyFirms,
    staleTime: 5 * 60_000,
  });

  return {
    firm: data?.find((firm) => firm.firmId === currentFirmId()),
    loading: isPending,
  };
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
