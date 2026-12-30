import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiError } from '@/lib/api';
import { fetchStockOnHand, type StockOnHand } from '@/lib/stock';

/** How many of a product are on hand; undefined until it is known. */
export type OnHand = (productId: string) => number | undefined;

/**
 * How many of each product a warehouse holds, for the windows documents are entered in.
 *
 * The quantities alone, which whoever may see the products may read. The valuation says
 * the same with what the goods cost beside it, and is a report that a salesman raising a
 * delivery note has no business needing.
 */
export function useOnHand(warehouseId: string, enabled = true): OnHand {
  const { data } = useQuery<StockOnHand, ApiError>({
    queryKey: ['stock-valuation', 'on-hand', warehouseId],
    queryFn: () => fetchStockOnHand(warehouseId),
    // Long enough for the lines of one window to share an answer, and no longer: what a
    // document has just brought in has to be there in the window opened after it.
    staleTime: 5 * 1000,
    enabled,
  });

  const totals = useMemo(() => {
    if (!data) return undefined;

    const held = new Map<string, number>();

    for (const row of data.rows) {
      held.set(row.productId, (held.get(row.productId) ?? 0) + row.quantity);
    }

    return held;
  }, [data]);

  return useCallback(
    (productId) => (totals === undefined ? undefined : (totals.get(productId) ?? 0)),
    [totals],
  );
}
