import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listAuditLog, type AuditLogQuery } from '@/lib/auditLog';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  request,
}));

const QUERY: AuditLogQuery = {
  module: '',
  userId: '',
  action: '',
  from: '',
  to: '',
  search: '',
  page: 1,
  pageSize: 25,
};

const asked = (): URLSearchParams =>
  new URLSearchParams(String(request.mock.calls[0]?.[0]).split('?')[1]);

describe('the days of the audit log', () => {
  beforeEach(() => {
    request.mockReset();
  });

  it("are the reader's own, from their midnight to the one after the last day", async () => {
    await listAuditLog({ ...QUERY, from: '2026-12-30', to: '2026-12-31' });

    // The trail keeps moments: the server's own midnight is three hours into a day in Doha.
    expect(asked().get('from')).toBe(new Date(2026, 11, 30).toISOString());
    expect(asked().get('until')).toBe(new Date(2027, 0, 1).toISOString());
    expect(asked().has('to')).toBe(false);
  });

  it('are left out where none was chosen', async () => {
    await listAuditLog({ ...QUERY, search: 'PEN-BL' });

    expect(asked().has('from')).toBe(false);
    expect(asked().has('until')).toBe(false);
    expect(asked().get('search')).toBe('PEN-BL');
  });
});
