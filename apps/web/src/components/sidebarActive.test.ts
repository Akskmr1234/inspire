import { describe, expect, it } from 'vitest';
import { yieldsToDeeper } from '@/components/AppShell';

/*
  A link is the page on show for its own route and the pages beneath it - a journal
  opened at /accounting/journals/42 is still Journals - unless another link in the
  menu is closer. Preferences is /settings; /settings/users is Users alone.
*/

const routes = [
  '/settings',
  '/settings/users',
  '/settings/roles',
  '/accounting/journals',
];

describe('yieldsToDeeper', () => {
  it('gives way to a deeper link that is the page on show', () => {
    expect(yieldsToDeeper('/settings', '/settings/users', routes)).toBe(true);
    expect(yieldsToDeeper('/settings', '/settings/roles/new', routes)).toBe(true);
  });

  it('keeps its own page, and pages beneath it no other link claims', () => {
    expect(yieldsToDeeper('/settings', '/settings', routes)).toBe(false);
    expect(
      yieldsToDeeper('/accounting/journals', '/accounting/journals/42', routes),
    ).toBe(false);
    expect(yieldsToDeeper('/settings/users', '/settings/users', routes)).toBe(false);
  });
});
