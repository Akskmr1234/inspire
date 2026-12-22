import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daysAgo, localDay, today } from '@/lib/dates';

/*
  Past midnight in Doha it is still yesterday in London. Read there, "today" put a bill
  made at half past twelve on the day before, and a report from the first of the month to
  today ended before it began.
*/

describe('today, by the calendar on the wall', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [0, 30],
    [12, 0],
    [23, 59],
  ])('is the day it is here at %i:%i', (hours, minutes) => {
    vi.setSystemTime(new Date(2027, 0, 1, hours, minutes));

    expect(today()).toBe('2027-01-01');
    expect(daysAgo(1)).toBe('2026-12-31');
    expect(daysAgo(30)).toBe('2026-12-02');
  });
});

it('writes a day as documents carry it', () => {
  expect(localDay(new Date(2026, 1, 3))).toBe('2026-02-03');
});
