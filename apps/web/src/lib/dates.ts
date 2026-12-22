/** A day as documents carry it, `yyyy-MM-dd`, by the reader's own calendar. */
export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The day it is where the reader sits.
 *
 * Not the day in London, which is what `toISOString` gives: for the first hours after
 * midnight in Doha or Mumbai that is still yesterday, and so were the bills made then.
 */
export function today(): string {
  return localDay(new Date());
}

/** The day so many days before today. */
export function daysAgo(days: number): string {
  const now = new Date();

  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
}
