import { test, expect } from '@playwright/test';
import { menu, mockSession } from './fixtures';

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`navigation, grid and dialog work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockSession(page);
    await page.goto('/inventory/units');
    await expect(page.getByText('A master record', { exact: true })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    // On a phone or a tablet, or beside the menu on a narrow window, the firm and branch
    // are one button, opening a panel with the two pickers at full width; a laptop's bar
    // has room for them itself.
    const workplace = page.getByRole('button', { name: /^Where you work/ });
    const oneButton = width < 1280;
    if (oneButton) await workplace.click();
    else await expect(workplace).toBeHidden();
    await expect(page.getByRole('combobox', { name: 'Firm', exact: true })).toBeVisible();
    await expect(
      page.getByRole('combobox', { name: 'Branch', exact: true }),
    ).toBeVisible();
    for (const select of await page
      .getByRole('combobox', { name: /^(Firm|Branch)$/ })
      .all()) {
      const bounds = await select.boundingBox();
      expect(bounds!.width).toBeGreaterThanOrEqual(oneButton ? 200 : 64);
    }
    if (oneButton) {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Where you work' })).toHaveCount(0);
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
    // A window all but fills a phone as it is, so there the room goes to its title.
    const fullScreen = dialog.getByRole('button', {
      name: /maximise|maximize|full screen|fullscreen/i,
    });
    if (width < 640) {
      await expect(fullScreen).toBeHidden();
    } else {
      await fullScreen.click();
      await expect(dialog).toHaveClass(/modal-fullscreen/);
    }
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

// A firm uploads whatever logo it has: the menu's top row fits it beside the button.
for (const [shape, width, height] of [
  ['wide', 900, 250],
  ['square', 400, 400],
  ['tall', 200, 500],
] as const) {
  test(`a ${shape} logo and the close button stay inside the phone's menu`, async ({
    page,
  }) => {
    const logo = await page.evaluate(
      ([w, h]) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')!.fillRect(0, 0, w, h);
        return canvas.toDataURL('image/png');
      },
      [width, height],
    );

    for (const { screen, textSize, language, named } of [
      { screen: 402, textSize: 'xsmall', language: 'en', named: false },
      { screen: 402, textSize: 'xsmall', language: 'ar', named: true },
      { screen: 320, textSize: 'large', language: 'en', named: true },
      { screen: 768, textSize: 'normal', language: 'en', named: false },
    ]) {
      const where = `${screen}px, ${textSize} text, ${language}, name ${named ? 'on' : 'off'}`;
      const context = await page
        .context()
        .browser()!
        .newContext({
          baseURL: test.info().project.use.baseURL!,
          viewport: { width: screen, height: 700 },
          reducedMotion: 'reduce',
        });
      const phone = await context.newPage();
      await mockSession(phone);
      await phone.addInitScript(
        (chosen) => localStorage.setItem('erp.language', chosen),
        language,
      );
      await phone.route('**/api/v1/settings/themes/mine', (route) =>
        route.fulfill({
          json: { mode: 'light', accent: null, textSize, sidebar: 'solid', logo },
        }),
      );
      await phone.route('**/api/v1/settings/preferences', (route) =>
        route.fulfill({
          json: { value: JSON.stringify({ showFirmNameInMenu: named }) },
        }),
      );

      await phone.goto('/inventory/units');
      await expect(phone.getByText('A master record', { exact: true })).toBeVisible();
      await phone.locator('header button[aria-expanded]').first().click();
      const menu = phone.getByRole('dialog');
      await expect(menu.locator(`img[src="${logo}"]`)).toBeVisible();
      await expect(menu.getByText('Main company', { exact: true })).toHaveCount(
        named ? 1 : 0,
      );

      // Measured together, so the menu sliding in moves none of it against the rest.
      const measured = await menu.evaluate((element) => {
        const at = (found: Element): { start: number; end: number; width: number } => {
          const { left, right, width } = found.getBoundingClientRect();
          return { start: left, end: right, width };
        };
        return {
          menu: at(element),
          picture: at(element.querySelector('img')!),
          button: at(element.querySelector('button')!),
        };
      });
      const { menu: whole, picture, button } = measured;

      for (const part of [picture, button]) {
        expect(part.start, where).toBeGreaterThanOrEqual(whole.start);
        expect(part.end, where).toBeLessThanOrEqual(whole.end);
      }

      // Side by side, whichever way the language reads, and large enough to be seen.
      expect(
        picture.end <= button.start || button.end <= picture.start,
        `${where}: the logo lies over the button`,
      ).toBe(true);
      expect(picture.width, where).toBeGreaterThanOrEqual(shape === 'tall' ? 25 : 45);

      await context.close();
    }
  });
}

test('the chosen theme and language are marked in full', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockSession(page);
  await page.goto('/inventory/units');
  await page.locator('.app-profile > button').click();

  for (const chosen of ['Light', 'Dark', 'English', 'العربية']) {
    const button = page.getByRole('button', { name: chosen, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(
        () =>
          button.evaluate((element) => {
            const marker = element.parentElement!.firstElementChild!;
            const under = marker.getBoundingClientRect();
            const over = element.getBoundingClientRect();
            return Math.max(
              Math.abs(under.left - over.left),
              Math.abs(under.right - over.right),
            );
          }),
        { message: `${chosen}: the marker and the word do not line up` },
      )
      .toBeLessThan(1);
  }
});

// In the bar where it has room for them, and in the profile's panel where it has not:
// never in neither, as the language was on a small laptop, and never in both.
test('the theme and the language can be chosen at every width', async ({ page }) => {
  await mockSession(page);
  await page.goto('/inventory/units');
  await expect(page.getByText('A master record', { exact: true })).toBeVisible();
  const person = page.locator('.app-profile > button');

  for (const width of [320, 390, 768, 1024, 1180, 1280, 1366, 1440, 1536, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await person.click();
    await expect(person).toHaveAttribute('aria-expanded', 'true');

    for (const choice of [/^(Theme|Dark)$/, /^(ع|العربية)$/]) {
      await expect(
        page.getByRole('button', { name: choice }),
        `${width}px, ${choice}`,
      ).toHaveCount(1);
    }

    await page.keyboard.press('Escape');
    await expect(person).toHaveAttribute('aria-expanded', 'false');
  }
});

test('a tap on the page closes the panel of where the user works, and nothing else', async ({
  page,
}) => {
  await page.setViewportSize({ width: 402, height: 760 });
  await mockSession(page);
  await page.goto('/inventory/units');
  await expect(page.getByText('A master record', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^Where you work/ }).click();
  const panel = page.getByRole('dialog', { name: 'Where you work' });
  await expect(panel).toBeVisible();

  // A button of the page itself, in plain sight under the panel.
  const edit = (await page
    .getByRole('button', { name: 'Edit', exact: true, includeHidden: true })
    .boundingBox())!;
  const shown = (await panel.boundingBox())!;
  expect(edit.y, 'the button is clear of the panel').toBeGreaterThan(
    shown.y + shown.height,
  );
  const at = { x: edit.x + edit.width / 2, y: edit.y + edit.height / 2 };
  // Safari on a phone tells a page nothing of a tap on what cannot be pressed, so what
  // takes it has to be a button: over a page merely locked, the panel never closed.
  const taken = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.ariaLabel,
    at,
  );
  expect(taken).toBe('Close');
  await page.mouse.click(at.x, at.y);

  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('beside a folded menu a tap opens a section, and a tap on the page puts it away', async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
  });
  const tablet = await context.newPage();
  await mockSession(tablet);
  await tablet.route('**/api/v1/menu', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...menu.items[0]!,
            id: 'stock',
            code: 'Stock',
            label: 'Stock',
            labelArabic: 'Stock',
            route: null,
            children: menu.items,
          },
        ],
      },
    }),
  );
  await tablet.goto('/inventory/units');
  await expect(tablet.getByText('A master record', { exact: true })).toBeVisible();

  await tablet.getByRole('button', { name: 'Stock', exact: true }).tap();
  const section = tablet.getByRole('navigation', { name: 'Stock', exact: true });
  await expect(section).toBeVisible();
  // Longer than the panel waits once a mouse has left it.
  await tablet.waitForTimeout(500);
  await expect(section).toBeVisible();

  await tablet.touchscreen.tap(900, 700);
  await expect(section).toHaveCount(0);
  await context.close();
});

// Names as long as firms and branches are given, on every width that has the bar.
test('the name of the screen keeps its room in the bar', async ({ page }) => {
  await mockSession(page);
  const firms = ['f1', 'f2'].map((firmId) => ({
    firmId,
    code: firmId,
    name: 'Northern Lights Trading & Contracting W.L.L.',
    baseCurrency: 'QAR',
    isActive: true,
    userCount: 1,
    branches: ['b1', 'b2'].map((branchId) => ({
      branchId,
      code: branchId,
      name: 'Industrial Area Branch, Street 42',
      isHeadOffice: branchId === 'b1',
      isActive: true,
      userCount: 1,
    })),
  }));
  await page.route('**/api/v1/platform/firms/mine', (route) =>
    route.fulfill({ json: firms }),
  );
  await page.route('**/api/v1/platform/branches/mine', (route) =>
    route.fulfill({ json: firms[0]!.branches }),
  );
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('/accounting/ledgers');
  const title = page.locator('h1.topbar-title');
  await expect(title).toHaveText('Chart of accounts');

  for (const width of [640, 744, 768, 1024, 1180, 1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(
        () =>
          title.evaluate((element) => ({
            cut: element.scrollWidth - element.clientWidth > 1,
            wider:
              document.documentElement.scrollWidth - document.documentElement.clientWidth,
          })),
        { message: `${width}px` },
      )
      .toEqual({ cut: false, wider: 0 });
  }
});

for (const { route, add, size } of [
  { route: '/sales/invoices', add: 'New invoice', size: 'large' },
  { route: '/sales/returns', add: 'New return', size: 'normal' },
  { route: '/purchase/invoices', add: 'New purchase', size: 'normal' },
  { route: '/purchase/returns', add: 'New return', size: 'large' },
]) {
  test(`every save button and caption of ${route} stays in its place, ${size} text`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockSession(page);
    await page.route('**/api/v1/settings/themes/mine', (route_) =>
      route_.fulfill({
        json: { mode: 'light', accent: null, textSize: size, sidebar: 'solid' },
      }),
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(route);
    await page.getByRole('button', { name: add, exact: true }).first().click();
    const sheet = page.getByRole('dialog').last();
    const bar = sheet.locator('footer', { has: page.getByRole('button') }).last();
    await expect(bar.getByRole('button', { name: /^Save/ }).first()).toBeVisible();

    for (const width of [1440, 1280, 1024, 900, 768, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const where = `${width}px`;

      await expect
        .poll(
          () =>
            bar.evaluate((element) => {
              const edge = element.getBoundingClientRect();
              return [...element.querySelectorAll('button')]
                .filter((button) => button.checkVisibility())
                .filter((button) => {
                  const { left, right } = button.getBoundingClientRect();
                  return left < edge.left - 1 || right > edge.right + 1;
                })
                .map((button) => button.textContent);
            }),
          { message: `${where}: buttons over the edge` },
        )
        .toEqual([]);

      // A caption stands over the value in its box: a second line would lie on it.
      const wrapped = await sheet.evaluate((element) =>
        [...element.querySelectorAll('.field-label')]
          .filter((label) => getComputedStyle(label).position === 'absolute')
          .filter((label) => label.getBoundingClientRect().height > 24)
          .map((label) => label.textContent),
      );
      expect(wrapped, `${where}: captions on two lines`).toEqual([]);
    }
  });
}

test('the till names its products beside the bill on a tablet', async ({ page }) => {
  await mockSession(page);
  await page.route('**/api/v1/sales/pos/status', (route) =>
    route.fulfill({
      json: {
        today: '2026-01-05',
        dayClosed: false,
        shift: {
          shiftId: 's1',
          businessDate: '2026-01-05',
          openedAtUtc: '2026-01-05T06:00:00Z',
          openingCash: 0,
          closedAtUtc: null,
          expectedCash: 0,
          countedCash: null,
          notes: null,
          takings: {
            salesCount: 0,
            returnsCount: 0,
            salesTotal: 0,
            returnsTotal: 0,
            cashTotal: 0,
            cardTotal: 0,
            onlineTotal: 0,
            creditTotal: 0,
            netTotal: 0,
          },
        },
      },
    }),
  );
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/sales/pos');
  const tile = page.locator('main button[title]', { hasText: 'P-0001' }).first();
  await expect(tile).toBeVisible();
  // With the menu open beside them, which is when there is least room for both.
  await page.getByRole('button', { name: 'Expand', exact: true }).click();

  // Wide enough for a word of its name, at the three widths a tablet has.
  for (const width of [1024, 1180, 768]) {
    await page.setViewportSize({ width, height: 768 });
    await expect
      .poll(() => tile.evaluate((element) => element.getBoundingClientRect().width), {
        message: `${width}px`,
      })
      .toBeGreaterThanOrEqual(140);
  }
});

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
  // A phone reaches both through the one button; each choice reloads the screen.
  const workplace = page.getByRole('button', { name: /^Where you work/ });
  await workplace.click();
  await page.getByRole('combobox', { name: 'Firm', exact: true }).selectOption('f2');
  await expect(page.getByText('A master record', { exact: true })).toBeVisible();
  await workplace.click();
  await expect(page.getByRole('combobox', { name: 'Firm', exact: true })).toHaveValue(
    'f2',
  );
  await page.getByRole('combobox', { name: 'Branch', exact: true }).selectOption('b2');
  await expect(page.getByText('A master record', { exact: true })).toBeVisible();
  await workplace.click();
  await expect(page.getByRole('combobox', { name: 'Branch', exact: true })).toHaveValue(
    'b2',
  );
  await page.keyboard.press('Escape');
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
