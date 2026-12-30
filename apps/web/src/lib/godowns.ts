import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { seesWholeFirm, sessionBranchIds, type ApiError } from '@/lib/api';
import { listEveryBranchsGodowns, type WarehouseSummary } from '@/lib/inventory';

/** The firm's godowns as a transfer between two of them needs to know them. */
export interface EveryGodown {
  /** Those in use, whichever branch they belong to. */
  readonly open: readonly WarehouseSummary[];
  /**
   * Whether goods can be sent from a godown, or taken into it, by the person signed in:
   * one of a branch of theirs, or one that every branch shares.
   */
  readonly isMine: (warehouseId: string) => boolean;
}

/**
 * Every branch's godowns. Lists elsewhere hold a person's own and the shared ones, which
 * would leave out the other end of a transfer between two branches.
 */
export function useEveryGodown(enabled = true): EveryGodown {
  const { data } = useQuery<readonly WarehouseSummary[], ApiError>({
    queryKey: ['warehouses', 'every-branch'],
    queryFn: listEveryBranchsGodowns,
    enabled,
  });

  return useMemo(() => {
    const branchOf = new Map((data ?? []).map((row) => [row.id, row.branchId]));
    const own = new Set(sessionBranchIds());
    const whole = seesWholeFirm();

    return {
      // Goods in transit is the road, not a place goods are sent to or asked for from.
      open: (data ?? []).filter((row) => row.isActive && !row.isTransit),
      isMine: (warehouseId) => {
        const branchId = branchOf.get(warehouseId);

        return whole || !branchId || own.has(branchId);
      },
    };
  }, [data]);
}

/** A godown as a picker offers it, with its branch beneath where it belongs to one. */
export function godownOption(warehouse: WarehouseSummary): {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
} {
  return {
    value: warehouse.id,
    label: warehouse.name,
    ...(warehouse.branchName ? { detail: warehouse.branchName } : {}),
  };
}
