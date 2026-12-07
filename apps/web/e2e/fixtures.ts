import type { Page } from '@playwright/test';
import { fixtureFor } from '../src/test/fixtures';

const branches = ['b1', 'b2'].map((branchId, i) => ({
  branchId,
  code: `BR${i}`,
  name: i ? 'Second branch' : 'Head office',
  isHeadOffice: !i,
  isActive: true,
  userCount: 1,
}));
const firms = ['f1', 'f2'].map((firmId, i) => ({
  firmId,
  code: `F${i}`,
  name: i ? 'Second company' : 'Main company',
  baseCurrency: 'AED',
  isActive: true,
  branches,
  userCount: 1,
}));
const token = `test.${Buffer.from(JSON.stringify({ branch_id: ['b1', 'b2'], firm_id: ['f1', 'f2'], name: 'Browser Tester', exp: 4102444800 })).toString('base64url')}.test`;
export const auth = {
  accessToken: token,
  refreshToken: 'browser-test',
  displayName: 'Browser Tester',
  expiresAtUtc: '2100-01-01T00:00:00Z',
  mustChangePassword: false,
};
export const menu = {
  items: [
    ['/dashboard', 'Dashboard'],
    ['/inventory/units', 'Units'],
    ['/inventory/products', 'Products'],
    ['/sales/customers', 'Customers'],
    ['/settings', 'Settings'],
  ].map(([route, label], i) => ({
    id: String(i),
    code: label,
    label,
    labelArabic: label,
    route,
    module: 'test',
    icon: null,
    children: [],
  })),
};

export async function mockSession(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('erp.refreshToken', 'browser-test');
    localStorage.setItem('erp.tenantCode', 'acme');
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === '/auth/logout') {
      await route.fulfill({ status: 204 });
      return;
    }
    let body: unknown;
    if (path === '/auth/refresh' || path === '/auth/login') body = auth;
    else if (path === '/menu') body = menu;
    else if (path === '/platform/firms/mine') body = firms;
    else if (path === '/platform/branches/mine') body = branches;
    else if (path.startsWith('/settings/')) body = { value: null };
    else if (path.startsWith('/grid-layouts/')) body = { state: null };
    else body = fixtureFor(path);
    await route.fulfill(
      body === undefined
        ? {
            status: 404,
            json: { title: 'Test.NoFixture', detail: `No fixture for ${path}` },
          }
        : { json: body },
    );
  });
}
