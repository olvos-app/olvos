// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investment plan against what was bought, month by month.
import { DEPOSIT_REASONS } from '../../shared/planning/planactual.mjs';
import { expect, type Locator, type Page, test } from './clock';
import { amounts, choose, chooseView, openSchedule } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

/** Presses Tab until `target` has focus, at most `limit` times (Safari's Tab skips buttons and links without Alt). */
async function tabTo(page: Page, target: Locator, limit = 25) {
  const key = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

test('investment actuals work on a dark phone, expand buys, and respect hidden amounts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('olvos-theme', 'dark'));
  await loadWorkspace(page);
  // The sample buys its index fund for 400 on the 1st.
  const saved = await page.request.post('/api/plan/save', {
    data: {
      currency: 'USD',
      lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/planning/month');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const comparison = page.getByRole('region', { name: 'Plan against actual' });
  await expect(comparison.getByText('On plan', { exact: true }).first()).toBeVisible();
  const followed = comparison.locator('.plan-followed-now');
  // The buy is on plan; more was deposited than set aside, which is a difference from the plan too.
  await expect(followed).toHaveText('Followed so far this month: 1 of 2 on plan, 1 ahead');
  const tolerance = comparison.getByRole('group', { name: 'Plan tolerance', exact: true });
  await expect(tolerance.getByRole('button', { name: '±5%', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(comparison.locator('.plan-actual-fill').first()).toHaveAttribute('style', /100%/);
  await comparison.locator('summary').filter({ hasText: 'Sample ETF' }).click();
  await expect(comparison.getByRole('list', { name: 'Buys found' })).toBeVisible();
  await expect(comparison.getByRole('listitem').filter({ hasText: 'Long-term portfolio' })).toHaveCount(1);
  await expect(comparison.getByText('Year so far', { exact: true })).toBeVisible();
  await amounts(page, 'Hide');
  await expect(comparison.locator('.plan-actual-track')).toHaveCount(0);
  await expect(comparison).not.toContainText('400.00');
  await expect(comparison).toContainText('•••••');
  expect(await fitsWidth(page)).toBeTruthy();
  await tolerance.getByRole('button', { name: '±0%', exact: true }).click();
  await expect(comparison.getByText('On plan', { exact: true }).first()).toBeVisible();
  await amounts(page, 'Show');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Your investment plan' });
  await expect(editor.getByLabel('Sample ETF each buy')).toHaveValue('400');
  await expect(editor.getByRole('checkbox', { name: 'Long-term portfolio' })).toBeChecked();
  await editor.getByRole('checkbox', { name: 'Long-term portfolio' }).uncheck();
  await editor.getByRole('button', { name: 'Save plan', exact: true }).click();
  await expect(comparison.getByText('Unknown', { exact: true }).first()).toBeVisible();
  await expect(comparison.locator('.plan-comparison-figures').first()).toHaveText(/^\S+ due$/);
  await expect(comparison).not.toContainText('— bought');
  await expect(comparison.locator('.plan-followed')).toHaveCount(0);
});

test('the plan followed over several months shows each month’s count, and what can’t be checked is said', async ({
  page,
}) => {
  const saved = await page.request.post('/api/plan/save', {
    data: {
      currency: 'USD',
      lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok()).toBeTruthy();
  // The months themselves are worked out on the server (tests/server/planning/planfollowed.test.mjs); here, how they are shown.
  await page.route('**/api/plan/followed', route =>
    route.fulfill({
      json: {
        tolerance: 5,
        months: [
          { month: '2026-07', checks: 2, followed: 2, behind: 0, ahead: 0, unknown: 0 },
          { month: '2026-08', checks: 2, followed: 1, behind: 1, ahead: 0, unknown: 0 },
          { month: '2026-09', checks: 2, followed: 0, behind: 0, ahead: 0, unknown: 2 },
          { month: '2026-10', checks: 3, followed: 1, behind: 0, ahead: 1, unknown: 1 },
        ],
      },
    }),
  );
  await page.goto('/#/planning/month');
  const comparison = page.getByRole('region', { name: 'Plan against actual' });
  await expect(comparison.locator('.plan-followed-now')).toHaveText(
    'Followed so far this month: 1 of 2 on plan, 1 ahead, 1 can’t be checked',
  );
  const months = comparison
    .getByRole('list', { name: 'The plan followed, month by month', exact: true })
    .getByRole('listitem');
  await expect(months).toHaveCount(4);
  await expect(months.nth(0)).toContainText('July 2026: 2 of 2 on plan');
  await expect(months.nth(1)).toContainText('August 2026: 1 of 2 on plan, 1 behind');
  await expect(months.nth(2)).toContainText('September 2026: nothing to check, 2 can’t be checked');
});

test('the overview’s plan card says a shared schedule once; its risk card lists what needs a look first', async ({
  page,
}) => {
  const line = (name: string, symbol: string, day: number) => ({ name, symbol, perBuy: 100, every: 'month', day });
  const save = (lines: object[]) => page.request.post('/api/plan/save', { data: { currency: 'EUR', lines } });
  expect((await save([line('Sample ETF', 'VOO', 1), line('Sample share', 'AAPL', 1)])).ok()).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await chooseView(page, 'Everything', page, 'Overview view');
  const card = (name: string) =>
    page.locator('.widget').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const plan = card('Investment plan');
  await expect(plan).toContainText('planned this month, on the 1st of each month');
  await expect(plan.locator('.plan-row')).toHaveCount(2);
  await expect(plan.locator('.plan-cadence')).toHaveCount(0);
  // Letters here: logos are off on the test server.
  await expect(plan.locator('.plan-row .avatar')).toHaveCount(2);
  const risk = card('Risk & drawdown');
  await expect(risk).toContainText(/\d items? to review/);
  await expect(risk.locator('.risk-checks li').first()).toHaveClass(/look/);
  expect((await save([line('Sample ETF', 'VOO', 1), line('Sample share', 'AAPL', 15)])).ok()).toBeTruthy();
  await page.reload();
  await chooseView(page, 'Everything', page, 'Overview view');
  await expect(plan.locator('.plan-cadence')).toHaveCount(2);
  await expect(plan).not.toContainText(', on the');
});

test('at the narrowest zoomed width, the followed months wrap inside their card', async ({ page }) => {
  // A 1440 px window at 500% zoom leaves 288 CSS pixels.
  await page.setViewportSize({ width: 288, height: 700 });
  const saved = await page.request.post('/api/plan/save', {
    data: {
      currency: 'USD',
      lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok()).toBeTruthy();
  // Six months, the most the card lists.
  await page.route('**/api/plan/followed', route =>
    route.fulfill({
      json: {
        tolerance: 5,
        months: ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map(month => ({
          month,
          checks: 2,
          followed: 2,
          behind: 0,
          ahead: 0,
          unknown: 0,
        })),
      },
    }),
  );
  await page.goto('/#/planning/month');
  const months = page.locator('.plan-followed-months');
  await expect(months.locator('li').first()).toBeVisible();
  const [list, items] = await months.evaluate(ul => [
    ul.getBoundingClientRect().right,
    Math.max(...[...ul.children].map(li => li.getBoundingClientRect().right)),
  ]);
  expect(items).toBeLessThanOrEqual(list + 0.5);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a reason several lines share is said once above them, and a line checked to an earlier day says so', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const saved = await page.request.post('/api/plan/save', {
    data: {
      currency: 'USD',
      lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok()).toBeTruthy();
  // The matching is worked out on the server (tests/server/planning/planactual.test.mjs); here, how its answer is laid out.
  const copyReason = 'This source does not say when money went into a copy. Import an account statement to follow it.';
  const measure = (extra: object) => ({
    planned: '100.00',
    due: '100.00',
    actual: null,
    status: 'unknown',
    reasons: [],
    buys: [],
    ...extra,
  });
  const period = (rows: object[]) => ({
    from: '2026-10-01',
    to: '2026-10-20',
    planned: '300.00',
    due: '300.00',
    actual: null,
    status: 'unknown',
    rows,
    deposits: measure({}),
  });
  const rows = [
    {
      id: 'fund',
      name: 'Sample ETF',
      since: '2026-10-01',
      ...measure({
        actual: '100.00',
        status: 'on-plan',
        through: '2026-10-18',
        buys: [{ date: '2026-10-01', accountId: 'ibkr', accountName: 'Sample broker', amount: '100.00' }],
      }),
    },
    { id: 'a', name: 'Trader one', since: '2026-10-01', ...measure({ reasons: [copyReason] }) },
    { id: 'b', name: 'Trader two', since: '2026-10-01', ...measure({ reasons: [copyReason] }) },
    {
      id: 'c',
      name: 'Trader three',
      since: '2026-10-01',
      ...measure({
        actual: '100.00',
        status: 'on-plan',
        observed: [
          {
            from: '2026-10-01T08:00:00Z',
            to: '2026-10-19T08:00:00Z',
            accountId: 'etoro',
            accountName: 'Sample copies',
            amount: '100.00',
          },
        ],
      }),
    },
  ];
  await page.route('**/api/plan/actual', route =>
    route.fulfill({
      json: {
        currency: 'USD',
        month: '2026-10',
        today: '2026-10-20',
        tolerance: 5,
        monthResult: period(rows),
        yearResult: { ...period(rows), throughMixed: true },
      },
    }),
  );
  await page.goto('/#/planning/month');
  const comparison = page.getByRole('region', { name: 'Plan against actual' });
  const notes = comparison.locator('.plan-actual-notes li');
  await expect(notes).toHaveCount(1);
  await expect(notes).toContainText(copyReason);
  await expect(notes).toContainText('Trader one, Trader two');
  // Said once: not again under each line.
  await expect(comparison.getByText(copyReason)).toHaveCount(1);
  const fund = comparison.locator('summary').filter({ hasText: 'Sample ETF' });
  await expect(fund).toContainText('Checked to Oct 18');
  await expect(fund).toContainText('On plan');
  await fund.click();
  await expect(comparison.getByRole('list', { name: 'Buys found' }).getByRole('listitem')).toHaveText(
    /Oct 1.*Sample broker/,
  );
  // The year line keeps the day it was checked to, and the year's total says its lines stop on different days.
  await expect(fund.locator('xpath=..')).toContainText(/Year so far.*, checked to Oct 18/);
  await expect(comparison.locator('div.plan-actual-line').filter({ hasText: 'Year so far' })).toContainText(
    'Lines checked to different days',
  );
  // A copy's money is what grew between two reads, never a dated buy.
  await comparison.locator('summary').filter({ hasText: 'Trader three' }).click();
  const seen = comparison.getByRole('list', { name: 'Added between two syncs' });
  await expect(seen.getByRole('listitem')).toHaveText(/Oct 1 to Oct 19.*Sample copies/);
  await expect(comparison.getByRole('list', { name: 'Buys found' })).toHaveCount(1);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('at Extra large text a line’s figures never run under its status, at any width', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Extra large');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'xlarge');
  const line = (id: string, name: string, actual: string, due: string, status: string) => ({
    id,
    name,
    since: '2026-10-01',
    planned: due,
    due,
    actual,
    status,
    reasons: [],
    buys: [],
  });
  const rows = [
    line('a', 'Sample world index fund', '12345.67', '12345.67', 'on-plan'),
    line('b', 'Sample coin', '75.00', '100000.00', 'behind'),
    line('c', 'Sample bond fund', '250000.00', '200000.00', 'ahead'),
    line('d', 'Sample property fund', '1234567.89', '1000000.00', 'ahead'),
  ];
  const period = {
    from: '2026-10-01',
    to: '2026-10-20',
    planned: '312345.67',
    due: '312345.67',
    actual: '262420.67',
    status: 'behind',
    rows,
    deposits: {
      planned: '1500000.00',
      due: '1500000.00',
      actual: '1234567.89',
      status: 'behind',
      reasons: [],
      buys: [],
    },
  };
  await page.route('**/api/plan/actual', route =>
    route.fulfill({
      json: {
        currency: 'CHF',
        month: '2026-10',
        today: '2026-10-20',
        tolerance: 5,
        monthResult: period,
        yearResult: period,
      },
    }),
  );
  await page.goto('/#/planning/month');
  const comparisons = page.getByRole('region', { name: 'Plan against actual' }).locator('.plan-comparison');
  // Four lines, the year and the deposits line; on a phone, a tablet, a small laptop and a wide screen.
  await expect(comparisons).toHaveCount(6);
  for (const width of [360, 700, 900, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const comparison of await comparisons.all()) {
      const [figures, status] = await Promise.all([
        comparison.locator('.plan-comparison-figures').boundingBox(),
        comparison.locator('.plan-status').boundingBox(),
      ]);
      const apart =
        figures!.x + figures!.width <= status!.x ||
        status!.x + status!.width <= figures!.x ||
        figures!.y + figures!.height <= status!.y ||
        status!.y + status!.height <= figures!.y;
      expect(apart, await comparison.textContent()).toBeTruthy();
      // Every figure whole: none clipped inside its box.
      expect(
        await comparison
          .locator('.plan-comparison-figures')
          .evaluate(element => element.scrollWidth <= element.clientWidth + 1),
      ).toBeTruthy();
    }
  }
  await expect(comparisons.first()).toContainText('12,345.67 bought, CHF');
});

test('a deposit reason a statement or file would answer leads to Sources; a gap or a source that never dates deposits does not', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const saved = await page.request.post('/api/plan/save', {
    data: {
      currency: 'USD',
      lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok()).toBeTruthy();
  const gap = 'Account history does not cover this period.';
  const deposits = {
    planned: '400.00',
    due: '400.00',
    actual: null,
    status: 'unknown',
    reasons: [DEPOSIT_REASONS.statement, DEPOSIT_REASONS.file, DEPOSIT_REASONS.none, gap],
    buys: [],
  };
  const period = {
    from: '2026-10-01',
    to: '2026-10-20',
    planned: '400.00',
    due: '400.00',
    actual: null,
    status: 'unknown',
    rows: [],
    deposits,
  };
  await page.route('**/api/plan/actual', route =>
    route.fulfill({
      json: {
        currency: 'USD',
        month: '2026-10',
        today: '2026-10-20',
        tolerance: 5,
        monthResult: period,
        yearResult: period,
      },
    }),
  );
  await page.goto('/#/planning/month');
  const comparison = page.getByRole('region', { name: 'Plan against actual' });
  await comparison.locator('summary').filter({ hasText: 'Deposits into linked accounts' }).click();
  const statement = comparison.getByText(DEPOSIT_REASONS.statement);
  await expect(statement).toBeVisible();
  // A way there beside each reason an import answers; none beside the history gap or a source that can't say.
  await expect(comparison.getByRole('link', { name: 'Open Sources' })).toHaveCount(2);
  await expect(comparison.getByText(DEPOSIT_REASONS.file).getByRole('link', { name: 'Open Sources' })).toHaveCount(1);
  await expect(comparison.getByText(DEPOSIT_REASONS.none).getByRole('link')).toHaveCount(0);
  await expect(comparison.getByText(gap).getByRole('link')).toHaveCount(0);
  await statement.getByRole('link', { name: 'Open Sources' }).click();
  await expect(page).toHaveURL(/#\/sources$/);
  await expect(page.getByRole('heading', { name: 'Sources', level: 1 })).toBeVisible();
});

// While its figures are on their way the comparison already has its rows, so the page below barely moves when they come.
for (const [width, size] of [
  [390, 'default'],
  [390, 'large'],
  [390, 'xlarge'],
  [1280, 'default'],
] as const) {
  test(`plan against actual keeps its size while its figures load, at ${width} px, ${size} text`, async ({ page }) => {
    const textSize = (value: string) =>
      page.request.post('/api/preferences', { data: { values: { 'olvos-text-size': value } } });
    expect((await textSize(size)).ok()).toBeTruthy();
    await page.setViewportSize({ width, height: 844 });
    await loadWorkspace(page);
    const saved = await page.request.post('/api/plan/save', {
      // In the accounts' own currency: no exchange rate is needed, so no shared reason is added above the rows.
      data: {
        currency: 'USD',
        lines: [
          { name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 },
          { name: 'Sample coin', symbol: 'BTC', accountIds: ['crypto'], perBuy: 50, every: 'month', day: 15 },
        ],
      },
    });
    expect(saved.ok()).toBeTruthy();
    let release = () => {};
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route('**/api/plan/actual', async route => {
      await held;
      await route.continue();
    });
    await page.goto('/#/planning/month');
    const comparison = page.getByRole('region', { name: 'Plan against actual' });
    // "Followed so far" is a read of its own, with a line of its own once it comes: measured after it.
    await expect(comparison.getByText('Followed so far this month')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-text-size', size);
    const waiting = comparison.getByRole('status', { name: 'Checking buy history…' });
    await expect(waiting).toBeVisible();
    await expect(comparison.locator('.plan-actual-line')).toHaveCount(4);
    await expect(comparison.locator('.plan-actual-line').first()).toContainText('Sample ETF');
    const height = async () => Math.round((await comparison.boundingBox())!.height);
    // Measured in the app's own font: one still on its way wraps the controls differently.
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const before = await height();
    release();
    await expect(waiting).toHaveCount(0);
    await expect(comparison.locator('summary').filter({ hasText: 'Sample ETF' })).toBeVisible();
    // Every line keeps its height, whether or not it has a second row of small text.
    const after = await height();
    expect((await textSize('default')).ok()).toBeTruthy();
    expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
  });
}

test('plan against actual: Tab reaches each line, Enter opens and closes it', async ({ page }) => {
  const saved = await page.request.post('/api/plan/save', {
    data: {
      currency: 'USD',
      lines: [{ name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 }],
    },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/planning/month');
  const comparison = page.getByRole('region', { name: 'Plan against actual' });
  const line = comparison.locator('details.plan-actual-line').filter({ hasText: 'Sample ETF' });
  await expect(line.locator('summary')).toBeVisible();
  await comparison.getByRole('textbox', { name: /month/i }).focus();
  await tabTo(page, line.locator('summary'));
  await expect(line).not.toHaveAttribute('open');
  await page.keyboard.press('Enter');
  await expect(line).toHaveAttribute('open');
  await expect(line.getByRole('list', { name: 'Buys found' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(line).not.toHaveAttribute('open');
  // On to the deposits line, which opens the same way.
  const deposits = comparison.locator('details.plan-actual-line').filter({ hasText: 'Deposits into linked accounts' });
  await tabTo(page, deposits.locator('summary'));
  await page.keyboard.press('Enter');
  await expect(deposits).toHaveAttribute('open');
});

test('a plan line linked to an asset records its buys so far as a holding, in one step', async ({ page }) => {
  expect(
    (
      await page.request.post(`/api/workspace`, { data: { version: 1, demo: false, accounts: [], transactions: [] } })
    ).ok(),
  ).toBeTruthy();
  // Every Monday, 130 into the example ETF (the synthetic service prices it at 130).
  const line = {
    name: 'Example ETF',
    group: '',
    assetClass: 'ETF',
    every: 'week',
    day: 1,
    perBuy: 130,
    minTrade: 0,
    symbol: 'EXON.DE',
    symbolCurrency: 'EUR',
  };
  expect((await page.request.post(`/api/plan/save`, { data: { currency: 'EUR', lines: [line] } })).ok()).toBeTruthy();
  await page.goto('/#/planning');
  const row = page.locator('.plan-row').first();
  // The closed schedule says a line waits to be recorded; the button is inside.
  await expect(page.locator('.plan-schedule > summary')).toContainText('1 to record');
  await openSchedule(page);
  // The test clock is Tuesday 20 October 2026: Mondays the 5th, 12th and 19th have passed.
  await row.getByRole('button', { name: /Record .*390.* bought/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await expect(dialog.getByRole('textbox', { name: 'How many' })).toHaveValue('3');
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue('2026-10-19');
  await dialog.getByRole('button', { name: 'Add holding' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('In your holdings up to');
  await expect(row.getByRole('button', { name: /Record .* bought/ })).toHaveCount(0);
  await expect(page.locator('.plan-schedule > summary')).not.toContainText('to record');

  await page.goto('/#/investments');
  await expect(page.getByText('Example ETF').first()).toBeVisible();
  await expect(page.locator('.stat').first()).toContainText('390');
});
