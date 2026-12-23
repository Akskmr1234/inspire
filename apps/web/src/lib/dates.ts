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

/**
 * A moment as the lists write their days, to the minute: `yyyy-MM-dd HH:mm`, by the
 * reader's own clock.
 *
 * Written the browser's way it was 12/1/2026 beside lists that say 2026-12-01, and which
 * of the two numbers was the month depended on whose browser it was.
 */
export function localMoment(at: Date | string): string {
  const when = typeof at === 'string' ? new Date(at) : at;
  const two = (part: number): string => String(part).padStart(2, '0');

  return `${localDay(when)} ${two(when.getHours())}:${two(when.getMinutes())}`;
}

/** The day so many days before today. */
export function daysAgo(days: number): string {
  const now = new Date();

  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
}
