import type { BatchStockRow } from '@/lib/stock';

/** How much of a line one batch supplies, and which of its units. */
export interface BatchShare {
  readonly batchId: string;
  readonly batchNumber: string;
  readonly expiresOn: string;
  readonly quantity: number;
  readonly serialNumbers: readonly string[];
}

/** Whether a batch can still be sold: something is left of it, and it has not expired. */
export function isSellable(batch: BatchStockRow): boolean {
  return batch.quantity > 0 && !(batch.daysToExpiry !== null && batch.daysToExpiry < 0);
}

/** To the six places a quantity is kept to, past what adding fractions leaves behind. */
const kept = (quantity: number): number => Math.round(quantity * 1_000_000) / 1_000_000;

/**
 * Shares a quantity out over the batches on the shelf.
 *
 * The units named go out of the batches they are in, and the rest comes from the batch
 * asked for and then from the others in the order the server lists them - the soonest to
 * expire first. What has expired is left alone, or with `expiredToo` taken last. Null
 * where the batches do not hold enough, which is for the screen to say: a batch is never
 * allowed below zero, so there is no share to give.
 */
export function shareOut({
  batches,
  quantity,
  serials = [],
  preferred = '',
  expiredToo = false,
}: {
  readonly batches: readonly BatchStockRow[];
  readonly quantity: number;
  readonly serials?: readonly {
    readonly number: string;
    readonly batchNumber: string | null;
  }[];
  readonly preferred?: string;
  readonly expiredToo?: boolean;
}): readonly BatchShare[] | null {
  const usable = batches.filter(
    (batch) => isSellable(batch) || (expiredToo && batch.quantity > 0),
  );
  const others = usable.filter((batch) => batch.batchNumber !== preferred);
  const ordered = [
    ...usable.filter((batch) => batch.batchNumber === preferred),
    ...others.filter(isSellable),
    ...others.filter((batch) => !isSellable(batch)),
  ];
  let left = Math.max(quantity - serials.length, 0);
  const shares: BatchShare[] = [];

  for (const batch of ordered) {
    const named = serials
      .filter((serial) => serial.batchNumber === batch.batchNumber)
      .map((serial) => serial.number);
    const free = Math.max(batch.quantity - named.length, 0);
    const taken = Math.min(free, left);

    left = kept(left - taken);

    if (named.length + taken > 0) {
      shares.push({
        batchId: batch.batchId,
        batchNumber: batch.batchNumber,
        expiresOn: batch.expiresOn ?? '',
        quantity: kept(named.length + taken),
        serialNumbers: named,
      });
    }
  }

  const placed = shares.reduce((sum, share) => sum + share.serialNumbers.length, 0);

  return left > 0 || placed < serials.length ? null : shares;
}

/** A batch holding less than its line takes, and how others could make it up. */
export interface BatchShortage {
  /** What is left of it. */
  readonly held: number;
  /** The same goods out of several batches, or null where all of them fall short. */
  readonly shares: readonly BatchShare[] | null;
}

/**
 * What a line is short of, or null where its batch holds enough.
 *
 * A batch cannot go below nothing, so the rest has to come out of others, each on a line
 * of its own - and never one that another line takes already.
 */
export function shortageOf({
  batches,
  chosen,
  quantity,
  serials = [],
  taken = [],
  expiredToo = false,
}: {
  readonly batches: readonly BatchStockRow[];
  /** The number of the batch the line takes. */
  readonly chosen: string;
  readonly quantity: number;
  /** The units it names, which are units of that batch. */
  readonly serials?: readonly string[];
  /** The numbers of the batches the product's other lines take. */
  readonly taken?: readonly string[];
  readonly expiredToo?: boolean;
}): BatchShortage | null {
  const held = batches.find((batch) => batch.batchNumber === chosen)?.quantity;

  if (held === undefined || quantity <= held) return null;

  return {
    held,
    shares: shareOut({
      batches: batches.filter((batch) => !taken.includes(batch.batchNumber)),
      quantity,
      serials: serials.map((number) => ({ number, batchNumber: chosen })),
      preferred: chosen,
      expiredToo,
    }),
  };
}

/**
 * Divides a line's discount between the lines it became, in proportion to what each
 * charges for, with whatever rounding leaves over on the last of those. A line that only
 * carries free units takes none of it.
 */
export function shareAmount(amount: number, parts: readonly number[]): readonly number[] {
  const whole = parts.reduce((sum, part) => sum + part, 0);
  const last = parts.findLastIndex((part) => part > 0);
  let left = amount;

  return parts.map((part, index) => {
    if (part <= 0) return 0;

    const share =
      index === last
        ? Math.round(left * 10_000) / 10_000
        : Math.round(((amount * part) / whole) * 100) / 100;
    left -= share;
    return share;
  });
}
