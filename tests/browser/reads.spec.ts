// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A read that fails is said as such, with a way to try again: never shown as no goals, no budgets, a missing card or
// a plan that starts from zero.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page, test } from './clock';
import { chartStyle, chooseView, overviewView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

/** Makes one endpoint fail until `heal` is called. */
async function failing(page: Page, path: string) {
  let broken = true;
  await page.route(`**/api/${path}`, route =>
    broken ? route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }) : route.fallback(),
  );
  return () => {
    broken = false;
  };
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test('goals that fail to load say so on Overview and in Planning, and come back on Try again', async ({ page }) => {
  expect(
    (
      await page.request.post('/api/goals/save', {
        data: { name: 'Synthetic trip', target: '1200.00', currency: 'EUR', date: null },
      })
    ).ok(),
  ).toBeTruthy();
  const heal = await failing(page, 'goals');
  await page.goto('/#/overview');
  const widget = page.locator('.widget[data-widget="goals"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget.getByRole('alert')).toContainText('Couldn’t load your goals.');
  await expect(widget).not.toContainText('Save for something');
  heal();
  await widget.getByRole('button', { name: 'Try again' }).click();
  await expect(widget).toContainText('Synthetic trip');
});

test('budgets that fail to load say so instead of waiting forever', async ({ page }) => {
  const heal = await failing(page, 'budgets');
  await page.goto('/#/overview');
  await overviewView(page, 'Spending');
  const widget = page.locator('.widget[data-widget="budgets"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget.getByRole('alert')).toContainText('Couldn’t load this month’s budgets.');
  heal();
  await widget.getByRole('button', { name: 'Try again' }).click();
  await expect(widget.getByRole('alert')).toHaveCount(0);
  await expect(widget).toContainText('No budgets yet');
});

test('a cash forecast that fails keeps its card and says so', async ({ page }) => {
  const heal = await failing(page, 'forecast');
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('alert').filter({ hasText: 'Couldn’t load the cash forecast.' }) });
  await expect(card).toBeVisible();
  heal();
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t load the cash forecast.' })).toHaveCount(0);
});

test('a plan whose average month fails to load says so rather than starting from nothing quietly', async ({ page }) => {
  const heal = await failing(page, 'cashflow/months');
  await page.goto('/#/planning');
  const notice = page.getByRole('alert').filter({ hasText: 'Couldn’t load your average month' });
  await expect(notice).toBeVisible();
  heal();
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect(notice).toHaveCount(0);
});

test('a refresh that fails says so while the last answer is still shown', async ({ page }) => {
  expect(
    (
      await page.request.post('/api/goals/save', {
        data: { name: 'Refresh synthetic trip', target: '1200.00', currency: 'EUR', date: null },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto('/#/planning/goal');
  await expect(page.getByText('Refresh synthetic trip')).toBeVisible();
  // The next read of the list fails (after another goal is saved elsewhere): the list stays, and says it may be old.
  const heal = await failing(page, 'goals');
  expect(
    (
      await page.request.post('/api/goals/save', {
        data: { name: 'Refresh second goal', target: '500.00', currency: 'EUR', date: null },
      })
    ).ok(),
  ).toBeTruthy();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Your goals', exact: true }) })
    .first();
  await expect(card.getByRole('alert')).toContainText('Couldn’t load your goals.');
  await expect(card).toContainText('Refresh synthetic trip');
  heal();
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card).toContainText('Refresh second goal');
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('cash flow figures kept while the next period loads are marked as updating, and go once it has failed', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  const totals = page.locator('.cash-summary');
  await expect(totals).toBeVisible();
  await expect(totals).not.toHaveClass(/updating|loading/);
  // The next period's totals take a while: the last ones stay, faded and busy.
  let release: () => void = () => {};
  await page.route('**/api/cashflow', async route => {
    await new Promise<void>(resolve => (release = resolve));
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(totals).toHaveClass(/updating/);
  await expect(totals).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(totals).not.toHaveClass(/updating/);
  await page.unroute('**/api/cashflow');
  await page.route('**/api/cashflow', route => route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }));
  // (a period not read yet, so the answer isn't already in memory)
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(page.getByText('Could not load cash-flow totals.', { exact: true })).toBeVisible();
  // The other period's figures are gone: under this period's name they would read as its own.
  await expect(totals).toHaveCount(0);
});

test('a planning return can be a loss, and a number a field can’t take is said, not quietly changed', async ({
  page,
}) => {
  await page.goto('/#/planning/growth');
  const rate = page.getByRole('textbox', { name: /Yearly return/ }).first();
  await rate.fill('-3');
  await expect(rate).not.toHaveAttribute('aria-invalid', 'true');
  const years = page.getByRole('textbox', { name: /^Years/ }).first();
  await years.fill('-5');
  await expect(years).toHaveAttribute('aria-invalid', 'true');
  await expect(years).toHaveValue('-5');
  await expect(page.getByText('Not below 0.')).toBeVisible();
  // Back to my numbers also undoes a value a field didn't take, even when that was the only change.
  const reset = page.getByRole('button', { name: 'Back to my numbers' }).first();
  await rate.fill('7');
  await page.getByRole('button', { name: 'Back to my numbers' }).first().click();
  await page.getByRole('button', { name: 'Clear what I typed', exact: true }).click();
  await years.fill('-5');
  await expect(reset).toBeEnabled();
  await reset.click();
  await page.getByRole('button', { name: 'Clear what I typed', exact: true }).click();
  await expect(years).not.toHaveAttribute('aria-invalid', 'true');
  await expect(years).not.toHaveValue('-5');
  await expect(page.getByText('Not below 0.')).toHaveCount(0);
});

test('a planning field says when a number is above what it takes, and keeps its unit', async ({ page }) => {
  await page.goto('/#/planning/growth');
  const rate = page.getByRole('textbox', { name: /Yearly return/ }).first();
  await rate.fill('1000');
  await expect(rate).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Not above 999.')).toBeVisible();
  await rate.fill('7');
  await expect(rate).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Not above 999.')).toHaveCount(0);
  const years = page.getByRole('textbox', { name: /^Years/ }).first();
  await years.fill('100');
  await expect(years).not.toHaveAttribute('aria-invalid', 'true');
  await years.fill('101');
  await expect(years).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.plan-field', { has: rate }).locator('.plan-input > span')).toHaveText('%');
  await expect(page.locator('.plan-field', { has: years }).locator('.plan-input > span')).toHaveText('years');
  await page.goto('/#/planning/retirement');
  const age = page.getByRole('textbox', { name: /^Your age|^Age/ }).first();
  await age.fill('500');
  await expect(age).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Not above 120.')).toBeVisible();
});

test('a search that finds nothing offers to clear it, not to connect a bank', async ({ page }) => {
  await page.goto('/#/cash-flow');
  const search = page.getByPlaceholder('Search description or category');
  await search.fill('zzz nothing like this');
  await expect(page.getByText('Nothing matches “zzz nothing like this” in this period')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Sources' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear the search' }).click();
  await expect(search).toHaveValue('');
  await expect(page.locator('.transactions-table tbody tr').first()).toBeVisible();
});

test('on a phone, each transaction across all accounts says which account it is in', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  const row = page.locator('.transactions-table tbody tr').filter({ hasText: 'Supermarket' }).first();
  await expect(row.locator('.show-sm-inline')).toBeVisible();
  await expect(row.locator('.show-sm-inline')).toContainText(/Travel card|Everyday account/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(row.locator('.show-sm-inline')).toBeHidden();
});

test('a server slow to answer shows that it is being reached, not a blank page', async ({ page }) => {
  let release: () => void = () => {};
  await page.route('**/api/auth/status', async route => {
    await new Promise<void>(resolve => (release = resolve));
    await route.fallback();
  });
  await page.goto('/#/overview');
  await expect(page.getByRole('status').filter({ hasText: 'Connecting to your server…' })).toBeVisible();
  release();
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
});

test('the cash forecast says only what is so: below zero, or above it, never graded against a made-up line', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Cash forecast' }) });
  await expect(card.locator('.risk-badge').filter({ hasText: /^(Below zero|Stays at or above zero)$/ })).toHaveCount(1);
  await expect(card).not.toContainText('Healthy');
});

test('a goal being typed isn’t lost to a stray tap outside, Escape or the close button', async ({ page }) => {
  await page.goto('/#/planning/goal');
  await page
    .getByRole('button', { name: /^Add a goal/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add a goal' });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole('button', { name: /^Add a goal/ })
    .first()
    .click();
  await dialog.getByRole('textbox').first().fill('A trip I was typing');
  for (const dismiss of [
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(5, 5),
    () => dialog.getByRole('button', { name: 'Close' }).click(),
  ]) {
    await dismiss();
    await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog.getByRole('textbox').first()).toHaveValue('A trip I was typing');
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))))
      .toBe(true);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole('button', { name: /^Add a goal/ })
    .first()
    .click();
  await dialog.getByRole('group', { name: 'Start from' }).getByRole('button').first().click();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
});

test('a new account whose only change is its currency still asks before it’s thrown away', async ({ page }) => {
  // Real data: the sample takes no new account.
  await loadWorkspace(page, { ...demoWorkspace(), demo: false });
  await page.goto('/#/assets');
  await page
    .getByRole('button', { name: /^Add account or asset/ })
    .first()
    .click();
  await page.getByRole('button', { name: /^Bank or cash/ }).click();
  const dialog = page.getByRole('dialog').last();
  await dialog.getByRole('combobox', { name: 'Currency' }).click();
  await page.getByRole('option', { name: /^USD/ }).first().click();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a pressable treemap is a group of buttons that answer Enter and Space', async ({ page }) => {
  await page.goto('/#/cash-flow');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Spending by category' }) })
    .first();
  await chartStyle(card, 'Treemap');
  const map = card.locator('svg.treemap');
  await expect(map).toHaveAttribute('role', 'group');
  const cell = map.getByRole('button').first();
  const name = (await cell.getAttribute('aria-label'))!;
  await cell.focus();
  await page.keyboard.press('Space');
  const category = /^Open (.+)$/.exec(name)![1]!;
  await expect(page.getByRole('button', { name: `Show all categories, not only ${category}` })).toBeVisible();
});

test('the phone’s Back on a typed form asks, keeps asking after Keep editing, and never goes past it', async ({
  page,
}) => {
  await page.goto('/#/planning/goal');
  await page
    .getByRole('button', { name: /^Add a goal/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: 'Add a goal' });
  await dialog.getByRole('textbox').first().fill('A trip I was typing');
  const back = () => page.evaluate(() => (window as unknown as { olvosBack: () => boolean }).olvosBack());
  expect(await back()).toBe(true);
  await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await back()).toBe(true);
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await page.waitForTimeout(500);
  expect(await back()).toBe(true);
  await expect(dialog.getByRole('alertdialog', { name: 'Discard what you typed?' })).toBeVisible();
  await expect(dialog.getByRole('textbox').first()).toHaveValue('A trip I was typing');
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await back()).toBe(false);
});

test('a page drawn from memory takes the newer answer once it has been fetched, without a reload', async ({ page }) => {
  await page.goto('/#/overview');
  // (the default view has no goals card until there is a goal)
  await overviewView(page, 'Everything');
  const widget = page.locator('.widget[data-widget="goals"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget).not.toContainText('Synthetic bicycle');
  // Saved from somewhere else (another device, a sync): this page isn't told.
  expect(
    (
      await page.request.post('/api/goals/save', {
        data: { name: 'Synthetic bicycle', target: '900.00', currency: 'EUR', date: null },
      })
    ).ok(),
  ).toBeTruthy();
  // A minute on, what the page read is old enough to be renewed behind the next reading of it.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 60_000;
  });
  // To another page and back, within the app (no reload: what was read stays in memory).
  await page.evaluate(() => (location.hash = '#/planning'));
  await expect(page.getByRole('heading', { name: 'Planning', exact: true })).toBeVisible();
  await page.evaluate(() => (location.hash = '#/overview'));
  await widget.scrollIntoViewIfNeeded();
  await expect(widget).toContainText('Synthetic bicycle');
});

test('monthly change that fails to load says so, not that there is too little history', async ({ page }) => {
  const heal = await failing(page, 'insights');
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Customise overview' })
    .getByRole('button', { name: 'Monthly change', exact: true })
    .click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const widget = page.locator('.widget[data-widget="monthly"]');
  await widget.scrollIntoViewIfNeeded();
  await expect(widget.getByRole('alert')).toContainText('Couldn’t load your net worth by month.');
  await expect(widget).not.toContainText('Not enough history yet');
  heal();
  await widget.getByRole('button', { name: 'Try again' }).click();
  await expect(widget.getByRole('alert')).toHaveCount(0);
});

test('life events that fail to load say so in Planning instead of an empty list to add to', async ({ page }) => {
  const heal = await failing(page, 'planning/events');
  await page.goto('/#/planning/retirement');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Life events' }) });
  await expect(card.getByRole('alert')).toContainText('Couldn’t load your life events.');
  await expect(card.getByRole('button', { name: 'Add a life event' })).toHaveCount(0);
  heal();
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByRole('button', { name: 'Add a life event' })).toBeVisible();
});

test('a runway and a year in review that fail to load say so, and come back on Try again', async ({ page }) => {
  let heal = await failing(page, 'runway');
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const runway = page.locator('section.card', { has: page.getByRole('heading', { name: 'Cash runway' }) });
  await expect(runway).toContainText('your cash runway');
  heal();
  await runway.getByRole('button', { name: 'Try again' }).click();
  await expect(runway.locator('.stat-answer')).toContainText('Cash alone lasts');

  heal = await failing(page, 'reports/year');
  await page.goto('/#/cash-flow/reports?view=year');
  await expect(page.getByText(/the year in review/)).toBeVisible();
  await expect(page.getByText('No transactions yet')).toHaveCount(0);
  heal();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.stat-answer')).toContainText('Kept');
  // Another year that fails keeps the choice of years, and no figures of the year before it.
  await page.route('**/api/reports/year', async route => {
    if (route.request().postDataJSON().year === '2025') {
      return route.fulfill({ status: 500, json: { error: 'Synthetic failure' } });
    }
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...(await response.json()), years: ['2026', '2025'] } });
  });
  await page.reload();
  await page.getByRole('combobox', { name: 'Year' }).click();
  await page.getByRole('option', { name: '2025' }).click();
  await expect(page.getByText(/the year in review/)).toBeVisible();
  await expect(page.locator('.stat-answer')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Year' }).click();
  await page.getByRole('option', { name: '2026' }).click();
  await expect(page.locator('.stat-answer')).toContainText('Kept');
});

test('a projection says it is one as a line and as a table', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  const chart = page.locator('.time-chart').first();
  await expect(chart.locator('desc')).toContainText('A projection, not recorded values.');
  await chartStyle(chart, 'Table');
  await expect(chart.locator('caption')).toContainText('A projection, not recorded values.');
});

test('net worth by month leads with what it is now, the month’s change and the year’s', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow/reports?view=months');
  const panel = page.locator('.stats.answer');
  await expect(panel.locator('.stat-answer')).toContainText('Net worth now');
  await expect(panel).toContainText('This month so far');
  // A year's change, from the same months the list shows.
  await expect(panel).toContainText('Since Oct 2025');
  await expect(panel).not.toContainText('From peak');
  // The panel and the newest row say the same amount.
  const now = await panel.locator('.stat-answer > strong').textContent();
  await expect(page.locator('.nw-months summary').first()).toContainText(now!);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('what couldn’t be read offline is read again by itself once back', async ({ page, context }) => {
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  // Each page's code is loaded first, so only its figures are missing.
  for (const path of ['planning/retirement', 'settings/health', 'sources', 'cash-flow/reports']) {
    await page.goto(`/#/${path}`);
    await expect(page.locator('main .card').first()).toBeVisible();
  }
  for (const [path, failed] of [
    ['planning/retirement', 'Couldn’t load your average month'],
    ['settings/health', 'Couldn’t run the checks'],
    ['sources', 'Could not load your sources'],
    ['cash-flow/reports?view=tax', 'Couldn’t load this report'],
  ]) {
    await page.goto('/#/overview');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await page.route('**/api/{cashflow/months,plan,health/data*,sources*,reports/tax*}', route => route.abort());
    await page.evaluate(to => (location.hash = to), `#/${path}`);
    await expect(page.getByText(new RegExp(failed)).first(), path).toBeVisible();
    await context.setOffline(true);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await context.setOffline(false);
    await expect(page.getByText(new RegExp(failed)), path).toHaveCount(0);
  }
});
