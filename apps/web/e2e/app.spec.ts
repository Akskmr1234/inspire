import { test, expect } from '@playwright/test';
import { mockSession } from './fixtures';

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`navigation, grid and dialog work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockSession(page);
    await page.goto('/inventory/units');
    await expect(page.getByText('A master record', { exact: true })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await expect(page.getByRole('combobox', { name: 'Firm', exact: true })).toBeVisible();
    await expect(
      page.getByRole('combobox', { name: 'Branch', exact: true }),
    ).toBeVisible();
    for (const select of await page.locator('.app-topbar select').all()) {
      const bounds = await select.boundingBox();
      expect(bounds!.width).toBeGreaterThanOrEqual(64);
    }
    const search = page.getByPlaceholder('Search…', { exact: true });
    await search.fill('does not exist');
    await expect(page.getByText('A master record', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.getByText('A master record', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'New unit', exact: true }).click();
    const dialog = page.getByRole('dialog').last();
    await expect(dialog.getByRole('heading', { name: 'New unit' })).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    await dialog
      .getByRole('button', { name: /maximise|maximize|full screen|fullscreen/i })
      .click();
    await expect(dialog).toHaveClass(/modal-fullscreen/);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /^yes$/i }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (width < 1024) {
      await page.getByRole('button', { name: 'Open menu', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page
        .getByRole('dialog')
        .getByRole('link', { name: 'Products', exact: true })
        .click();
      await expect(page).toHaveURL(/\/inventory\/products$/);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } else {
      await page.getByRole('link', { name: 'Products', exact: true }).click();
      await expect(page).toHaveURL(/\/inventory\/products$/);
    }
  });
}

test('grid exports and report filters remain usable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page);
  await page.goto('/inventory/units');
  await expect(page.getByText('A master record', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'List options', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /export/i }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  await page.goto('/accounting/trial-balance');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Filters', exact: true }),
  ).toHaveAttribute('aria-expanded', 'true');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});

test('long payment-provider actions fit and work on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mockSession(page);
  await page.goto('/masters/online-payment-types');
  const add = page.getByRole('button', { name: /^Add Google Pay/ });
  await expect(add).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  await add.click();
  await expect(page.locator('input[value="Google Pay"]')).toBeVisible();
  await expect(add).toHaveCount(0);
});

test('company, branch, theme, language, command search and sign-out controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSession(page);
  await page.goto('/inventory/units');
  await expect(page.getByText('A master record', { exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Firm', exact: true }).selectOption('f2');
  await expect(page.getByRole('combobox', { name: 'Firm', exact: true })).toHaveValue(
    'f2',
  );
  await page.getByRole('combobox', { name: 'Branch', exact: true }).selectOption('b2');
  await expect(page.getByRole('combobox', { name: 'Branch', exact: true })).toHaveValue(
    'b2',
  );
  await page.getByRole('button', { name: /My profile$/ }).click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.getByRole('button', { name: 'العربية', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Search the menu', exact: true }).click();
  await page.getByRole('dialog').getByRole('combobox').fill('products');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/inventory\/products$/);
  await page.getByRole('button', { name: /My profile$/ }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
});
