import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

// Opt-in: this suite only writes to an explicitly configured disposable instance.
// The route sweep is read-only; the workflow test creates a uniquely named unit.
test.skip(
  process.env.E2E_LIVE !== '1',
  'Set E2E_LIVE=1 against the disposable seeded API.',
);
// Hundreds of route snapshots make traces costly; persist the route report and
// failure screenshots instead. The focused interaction suite retains traces.
test.use({ trace: 'off' });

const routes = [
  ...new Set(
    [
      ...readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8').matchAll(
        /path="(\/[^":]*)"/g,
      ),
    ].map((match) => match[1]!),
  ),
].filter((path) => !['/login', '/change-password'].includes(path));

async function signIn(page: Page) {
  await page.goto('/login');
  const company = page.getByLabel('Company code');
  if (await company.isVisible()) await company.fill(process.env.E2E_COMPANY || 'inspire');
  await page.getByLabel('User name or email').fill(process.env.E2E_USERNAME || 'admin');
  await page
    .getByLabel('Password', { exact: true })
    .fill(process.env.E2E_PASSWORD || 'Integ-Test-1');
  // Separate cold API startup from the UI's render deadline, and report an
  // authentication failure directly instead of timing out on the next screen.
  const signedIn = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/auth/login') &&
      response.request().method() === 'POST',
    { timeout: 45_000 },
  );
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  expect((await signedIn).status(), 'Sign-in response').toBe(200);
  await expect(page.locator('#main')).toBeVisible();
  await expect(page).not.toHaveURL(/\/(login|change-password)(?:\?|$)/);
}

test('simultaneous sign-ins on two devices reach the application', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const phone = await browser.newContext({
    baseURL: baseURL ?? 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
  });
  const desktop = await browser.newContext({
    baseURL: baseURL ?? 'http://127.0.0.1:4173',
    viewport: { width: 1440, height: 900 },
  });
  try {
    const pages = await Promise.all([phone.newPage(), desktop.newPage()]);
    await Promise.all(pages.map(signIn));
  } finally {
    await Promise.all([phone.close(), desktop.close()]);
  }
});

for (const width of [320, 390, 768, 1440]) {
  test(`all registered screens fit at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width, height: 900 });
    await signIn(page);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 500)
        errors.push(`${response.status()} ${response.url()}`);
    });
    const report: { route: string; width: number; alerts: string[]; buttons: number }[] =
      [];
    for (const route of routes) {
      const destination =
        route === '/accounting/vouchers/new' ? '/accounting/journals/new' : route;
      await page.evaluate((path) => {
        history.pushState(
          { ...history.state, idx: (history.state?.idx ?? 0) + 1 },
          '',
          path,
        );
        window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      }, route);
      // The URL changes before a lazy screen has committed. The shell is inside
      // the route's Suspense boundary, so this marker identifies the rendered page.
      await expect(page.locator('#main')).toHaveAttribute('data-route', destination);
      await page.waitForLoadState('networkidle', { timeout: 20_000 });
      await expect(page).toHaveURL(
        new RegExp(`${destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      );
      await expect(page.getByRole('heading').first()).toBeVisible();
      if (report.length % 10 === 0) console.log(`${width}px: checking ${route}`);
      const actual = await page.evaluate(() => document.documentElement.scrollWidth);
      const alerts = await page.getByRole('alert').allTextContents();
      report.push({
        route,
        width: actual,
        alerts,
        buttons: await page.getByRole('button').count(),
      });
      expect
        .soft(actual, `${route}: viewport overflow at ${width}px`)
        .toBeLessThanOrEqual(width + 1);
      expect
        .soft(
          alerts.filter((text) =>
            /could not be displayed|No fixture|Internal Server|An unexpected error/i.test(
              text,
            ),
          ),
          `${route}: errors`,
        )
        .toEqual([]);
      if (width === 390) {
        const create = page.getByRole('button', { name: /^New / }).first();
        if (await create.isVisible()) {
          await create.click();
          await page.waitForLoadState('networkidle', { timeout: 20_000 });
          const dialog = page.getByRole('dialog').last();
          if (await dialog.isVisible()) {
            const box = await dialog.boundingBox();
            expect(box, `${route}: creation dialog stays visible`).not.toBeNull();
            expect.soft(box!.x, `${route}: dialog left edge`).toBeGreaterThanOrEqual(0);
            expect
              .soft(box!.x + box!.width, `${route}: dialog right edge`)
              .toBeLessThanOrEqual(width + 1);
            expect
              .soft(
                await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
                `${route}: dialog content overflow`,
              )
              .toBe(true);
            const close = dialog
              .getByRole('button', { name: 'Close', exact: true })
              .first();
            if (await close.isVisible()) {
              await close.click();
              const confirmation = page.getByRole('alertdialog');
              if (await confirmation.isVisible())
                await confirmation
                  .getByRole('button', { name: 'Yes', exact: true })
                  .click();
              await expect(dialog).toHaveCount(0);
            }
          }
        }
      }
      if (actual > width + 1)
        await page.screenshot({
          path: testInfo.outputPath(route.replaceAll('/', '_') + '.png'),
          fullPage: true,
          animations: 'disabled',
        });
    }
    expect(errors).toEqual([]);
    const reportPath = testInfo.outputPath('route-report.json');
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    await testInfo.attach('route-report', {
      path: reportPath,
      contentType: 'application/json',
    });
  });
}

test('unit create, search, edit, withdraw and restore through the real API', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto('/inventory/units');
  await page.getByRole('button', { name: 'New unit', exact: true }).click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  const name = `Browser test ${Date.now()}`;
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await dialog.getByLabel('Symbol', { exact: true }).fill('bt');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const confirmation = page.getByRole('alertdialog');
  await confirmation.getByRole('button', { name: /^yes$/i }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByPlaceholder('Search…', { exact: true }).fill(name);
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill(name + ' edited');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await page.getByRole('alertdialog').getByRole('button', { name: /^yes$/i }).click();
  await expect(page.getByText(name + ' edited', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page.getByText(name + ' edited', { exact: true })).toHaveCount(0);
  await page.getByLabel('Include withdrawn').check();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  const restored = page.getByRole('listitem').filter({ hasText: name + ' edited' });
  await expect(
    restored.getByRole('button', { name: 'Withdraw', exact: true }),
  ).toBeEnabled();
});
