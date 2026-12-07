import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const viewports = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
  { width: 844, height: 390 },
];

for (const viewport of viewports) {
  for (const language of ['en', 'ar']) {
    test(`login fits ${viewport.width}×${viewport.height} in ${language}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(
        (lang) => localStorage.setItem('erp.language', lang),
        language,
      );
      await page.goto('/login');
      await expect(page.locator('#password')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute(
        'dir',
        language === 'ar' ? 'rtl' : 'ltr',
      );
      await expect
        .poll(() =>
          page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        )
        .toBe(true);
      const submit = page.locator('button[type="submit"]');
      await submit.scrollIntoViewIfNeeded();
      await expect(submit).toBeInViewport();
      await expect(page.locator('#password')).toHaveAttribute('type', 'password');
      await page.locator('button[aria-pressed]').last().click();
      await expect(page.locator('#password')).toHaveAttribute('type', 'text');
    });
  }
}

for (const theme of ['light', 'dark']) {
  test(`login accessibility and reduced motion in ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((theme) => localStorage.setItem('erp.theme', theme), theme);
    await page.goto('/login');
    await expect(page.locator('#userName')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
    expect(
      await page
        .locator('.login-card')
        .evaluate((node) => parseFloat(getComputedStyle(node).animationDuration)),
    ).toBeLessThan(0.01);
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'English', exact: true }),
    ).toBeFocused();
  });
}

test('validates, masks passwords, handles failed requests and permits retry', async ({
  page,
}) => {
  let calls = 0;
  await page.route('**/api/v1/auth/login', async (route) => {
    calls++;
    await route.fulfill({
      status: 401,
      json: {
        title: 'Authentication.InvalidCredentials',
        detail: 'Invalid credentials. Please try again.',
      },
    });
  });
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  expect(calls).toBe(0);
  await page.getByLabel('User name or email').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.locator('#password')).toHaveValue('test-password');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Invalid credentials');
  await expect(page.locator('#password')).toBeFocused();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect.poll(() => calls).toBe(2);
});

test('remembers company, changes language and handles an unavailable server', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('erp.tenantCode', 'acme'));
  await page.route('**/api/v1/auth/login', (route) => route.abort());
  await page.goto('/login?passwordChanged=1');
  await expect(page.getByRole('status')).toContainText('Password changed');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(page.getByLabel('Company code')).toHaveValue('acme');
  await expect(page.getByLabel('Company code')).toBeFocused();
  await page.getByLabel('User name or email').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not reach the server');
  await page.getByRole('button', { name: 'العربية', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});
