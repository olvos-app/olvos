// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The month's contribution review: planned, recorded and allowance room, the step that needs a look leading, and an
// amount set for the month never taken for a recorded buy.
import { expect, type Page, test } from './clock';
import { openSchedule } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

const step = (page: Page, name: string) => page.locator('.contribution-review li').filter({ hasText: name });

test('what can’t be compared leads the review, with its reason, and no allowance is said', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  // Every Monday, 130 into the example ETF, with no account named for its buys.
  const line = { name: 'Example ETF', every: 'week', day: 1, perBuy: 130, symbol: 'EXON.DE', symbolCurrency: 'EUR' };
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [line] } })).ok()).toBeTruthy();
  // An account to name in an allowance later.
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE45',
      name: 'Example Kept Fund',
      assetClass: 'Fund',
      currency: 'EUR',
      quantity: 1,
      price: 2,
      date: '2026-03-10',
    },
  });
  expect(added.ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/month');
  await expect(step(page, 'What you planned')).toContainText('due by today');
  const recorded = step(page, 'What was recorded');
  await expect(recorded).toContainText('Not known for 1 line.');
  await recorded.getByRole('button', { name: 'What is What was recorded?' }).click();
  await expect(page.locator('.info-pop')).toContainText('Link the accounts used by this plan.');
  await page.keyboard.press('Escape');
  await expect(recorded).toHaveAttribute('aria-current', 'step');
  // No allowance yet: said, not counted as known room.
  const allowance = step(page, 'Room left in each allowance');
  await expect(allowance).toContainText('No allowance set');
  // Its link brings the card that answers it into view.
  await allowance.getByRole('button', { name: 'See allowances' }).click();
  await expect(page.locator('.contribution-limits')).toBeInViewport();
  // One added in the page, with no reload: the review reads its room as the allowances card does.
  await page.locator('.contribution-limits').getByRole('button', { name: 'Add a limit' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Name', { exact: true }).fill('Example allowance');
  await form.getByLabel('Limit amount', { exact: true }).fill('1000');
  await form.getByRole('checkbox', { name: 'Added by hand' }).check();
  await form.getByRole('button', { name: 'Save limit' }).click();
  await expect(form).toHaveCount(0);
  // A hand-kept account doesn't prove what it holds covers the year: its room is said to be not known.
  await expect(allowance).toContainText('Example allowance: room not known.');
  expect(await fitsWidth(page)).toBeTruthy();
});

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a month that is on plan with known room says so, at ${width} px in ${scheme}`, async ({ page }) => {
    // The sample buys its index fund for 400 on the 1st.
    const line = { name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 };
    expect((await page.request.post('/api/plan/save', { data: { currency: 'USD', lines: [line] } })).ok()).toBeTruthy();
    // The sample keeps no allowance of its own: one with nothing paid in against it yet, as the read answers.
    let over = false;
    await page.route('**/api/limits', route =>
      route.fulfill({
        json: {
          limits: [
            {
              id: 'example',
              name: 'Example allowance',
              amount: '20000.00',
              currency: 'USD',
              yearStart: '01-01',
              accountIds: [],
              withdrawalsRestore: false,
              used: over ? '20500.00' : '0.00',
              remaining: over ? '-500.00' : '20000.00',
              percent: over ? 102.5 : 0,
              yearFrom: '2026-01-01',
              yearTo: '2026-12-31',
              unknown: 0,
              incompleteAccounts: [],
            },
          ],
        },
      }),
    );
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/planning/month');
    const recorded = step(page, 'What was recorded');
    await expect(recorded).toContainText('On plan');
    await expect(recorded).not.toHaveAttribute('aria-current', 'step');
    await expect(step(page, 'Room left in each allowance')).toContainText('Example allowance: $20,000.00 left.');
    await expect(page.locator('.contribution-review')).toContainText('Everything here is known for this month.');
    // The plan is in dollars and the page in euros: only the plan card's own total, with no due beside it.
    await expect(step(page, 'What you planned')).toContainText('€333.33 this month.');
    // An amount set for the month, in the page with no reload: the review reads again with the plan card, says the
    // amount changes the plan and not what was recorded, and no longer sets the plan's due beside the amount set.
    await openSchedule(page);
    const row = page.locator('.plan-row').first();
    await row.getByRole('button', { name: 'Record a different amount' }).click();
    await row.getByRole('textbox').fill('50');
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(recorded).toContainText('that changes the plan, not what your accounts recorded');
    await expect(step(page, 'What you planned')).not.toContainText('€333.33');
    // An allowance used past its amount: over, not a negative room, and it leads.
    over = true;
    await page.reload();
    const allowance = step(page, 'Room left in each allowance');
    await expect(allowance).toContainText('Example allowance: over by $500.00.');
    await expect(allowance).toHaveAttribute('aria-current', 'step');
    // Hidden amounts hide the review's too.
    await page.getByRole('button', { name: 'Hide amounts' }).first().click();
    await expect(page.locator('.contribution-review')).not.toContainText('500.00');
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('a read that fails again keeps its last answer shown as last known, with a retry, and never as all known', async ({
  page,
}) => {
  const line = { name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 };
  expect((await page.request.post('/api/plan/save', { data: { currency: 'USD', lines: [line] } })).ok()).toBeTruthy();
  const fail = { limits: false, plan: false };
  await page.route('**/api/limits', route =>
    fail.limits
      ? route.fulfill({ status: 503, json: { error: 'Unavailable' } })
      : route.fulfill({
          json: {
            limits: [
              {
                id: 'example',
                name: 'Example allowance',
                amount: '20000.00',
                currency: 'USD',
                yearStart: '01-01',
                accountIds: [],
                withdrawalsRestore: false,
                used: '0.00',
                remaining: '20000.00',
                percent: 0,
                yearFrom: '2026-01-01',
                yearTo: '2026-12-31',
                unknown: 0,
                incompleteAccounts: [],
              },
            ],
          },
        }),
  );
  await page.route('**/api/plan', route =>
    fail.plan ? route.fulfill({ status: 503, json: { error: 'Unavailable' } }) : route.continue(),
  );
  await page.goto('/#/planning/month');
  const review = page.locator('.contribution-review');
  const allowance = step(page, 'Room left in each allowance');
  const planned = step(page, 'What you planned');
  await expect(review).toContainText('Everything here is known for this month.');
  // An amount set for the month reads every step again; the allowances' read fails this time.
  const row = page.locator('.plan-row').first();
  await openSchedule(page);
  async function setAmount(amount: string) {
    await row.getByRole('button', { name: 'Record a different amount' }).click();
    await row.getByRole('textbox').fill(amount);
    await row.getByRole('button', { name: 'Save' }).click();
  }
  fail.limits = true;
  await setAmount('50');
  await expect(allowance).toContainText('it shows what was last known');
  await expect(allowance).toContainText('Example allowance: $20,000.00 left.');
  await expect(allowance).toContainText('Not known');
  await expect(allowance).toHaveAttribute('aria-current', 'step');
  await expect(review).not.toContainText('Everything here is known');
  fail.limits = false;
  await allowance.getByRole('button', { name: 'Try again' }).click();
  await expect(allowance).not.toContainText('last known');
  await expect(allowance).toContainText('Known');
  // The plan's read fails the next time: its last amount stays, said to be the last known.
  fail.plan = true;
  await row.getByRole('button', { name: 'Back to the plan' }).click();
  await expect(planned).toContainText('it shows what was last known');
  await expect(planned).toContainText('this month.');
  await expect(review).not.toContainText('Everything here is known');
  fail.plan = false;
  await planned.getByRole('button', { name: 'Try again' }).click();
  await expect(planned).not.toContainText('last known');
});

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`a total on plan with lines off their own schedule names them and opens the first, at ${width} px`, async ({
    page,
  }) => {
    await loadWorkspace(page, EMPTY);
    const lines = [
      { name: 'Example One', every: 'month', day: 1, perBuy: 100, symbol: 'EXONE.DE', symbolCurrency: 'EUR' },
      { name: 'Example Two', every: 'month', day: 1, perBuy: 100, symbol: 'EXTWO.DE', symbolCurrency: 'EUR' },
    ];
    expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines } })).ok()).toBeTruthy();
    // One line bought nothing, the other twice its amount: 200 in all against 200 planned.
    const measure = (planned: string, actual: string, status: string) => ({
      planned,
      due: planned,
      actual,
      status,
      reasons: [],
      buys: [],
    });
    const period = (from: string) => ({
      ...measure('200.00', '200.00', 'on-plan'),
      from,
      to: '2026-10-31',
      rows: [
        { id: 'one', name: 'Example One', since: '2026-01-01', ...measure('100.00', '0.00', 'behind') },
        { id: 'two', name: 'Example Two', since: '2026-01-01', ...measure('100.00', '200.00', 'ahead') },
      ],
      deposits: measure('0.00', '0.00', 'on-plan'),
    });
    await page.route('**/api/plan/actual', route =>
      route.fulfill({
        json: {
          currency: 'EUR',
          month: '2026-10',
          today: '2026-10-15',
          tolerance: 5,
          monthResult: period('2026-10-01'),
          yearResult: period('2026-01-01'),
        },
      }),
    );
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/planning/month');
    const recorded = step(page, 'What was recorded');
    // The total is on plan, and the review doesn't let that stand for every line.
    await expect(recorded).toContainText('On plan');
    await expect(recorded).toContainText('By line: 1 below its schedule, 1 above its schedule.');
    await expect(recorded).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.contribution-review')).not.toContainText('Everything here is known');
    // Its link opens the line below its schedule in the plan against actual card, focus on it.
    await recorded.getByRole('button', { name: 'See Example One' }).click();
    const line = page.locator('.plan-actual-line[data-line="one"]');
    await expect(line).toHaveAttribute('open', '');
    await expect(line.locator('summary')).toBeFocused();
    await expect(line).toBeInViewport();
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

/** The plan against actual answer for two lines of 100 each, with these statuses and amounts recorded. */
async function twoLines(
  page: Page,
  total: { actual: string; status: string },
  one: { actual: string; status: string },
  two: { actual: string; status: string },
) {
  await loadWorkspace(page, EMPTY);
  const lines = [
    { name: 'Example One', every: 'month', day: 1, perBuy: 100, symbol: 'EXONE.DE', symbolCurrency: 'EUR' },
    { name: 'Example Two', every: 'month', day: 1, perBuy: 100, symbol: 'EXTWO.DE', symbolCurrency: 'EUR' },
  ];
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines } })).ok()).toBeTruthy();
  const measure = (planned: string, actual: string, status: string) => ({
    planned,
    due: planned,
    actual,
    status,
    reasons: [],
    buys: [],
  });
  await page.route('**/api/plan/actual', async route => {
    const { month } = route.request().postDataJSON();
    const period = (from: string) => ({
      ...measure('200.00', total.actual, total.status),
      from,
      to: `${month}-28`,
      rows: [
        { id: 'one', name: 'Example One', since: '2026-01-01', ...measure('100.00', one.actual, one.status) },
        { id: 'two', name: 'Example Two', since: '2026-01-01', ...measure('100.00', two.actual, two.status) },
      ],
      deposits: measure('0.00', '0.00', 'on-plan'),
    });
    await route.fulfill({
      json: {
        currency: 'EUR',
        month,
        today: '2026-10-15',
        tolerance: 5,
        monthResult: period(`${month}-01`),
        yearResult: period('2026-01-01'),
      },
    });
  });
}

test('a total behind with one line on plan names the line that is behind, not the one on plan', async ({ page }) => {
  await twoLines(
    page,
    { actual: '100.00', status: 'behind' },
    { actual: '100.00', status: 'on-plan' },
    { actual: '0.00', status: 'behind' },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/month');
  const recorded = step(page, 'What was recorded');
  await expect(recorded).toContainText('Behind');
  await expect(recorded).toContainText('By line: 1 below its schedule.');
  await expect(recorded).not.toContainText('By line: .');
  await expect(recorded.getByRole('button', { name: 'See Example Two' })).toBeVisible();
});

test('a review line’s link never opens that line in another month the card shows', async ({ page }) => {
  await twoLines(
    page,
    { actual: '200.00', status: 'on-plan' },
    { actual: '0.00', status: 'behind' },
    { actual: '200.00', status: 'ahead' },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/planning/month');
  const recorded = step(page, 'What was recorded');
  await expect(recorded).toContainText('By line: 1 below its schedule, 1 above its schedule.');
  // The card turned to September; the review is October's.
  const card = page.locator('.plan-actual');
  await card.getByLabel('Comparison month').fill('2026-09');
  await expect(card).toHaveAttribute('data-month', '2026-09');
  await recorded.getByRole('button', { name: 'See Example One' }).click();
  // September's line stays closed: the card is brought into view with its heading focused instead.
  await expect(card.locator('.plan-actual-line[data-line="one"]')).not.toHaveAttribute('open', '');
  await expect(card.locator('h2, h3').first()).toBeFocused();
  await expect(card).toHaveAttribute('data-month', '2026-09');
});

/** A plan in euros buying into the sample's dollar account: no daily rate on the test server, so its total is unknown. */
async function planWithoutRate(page: Page) {
  const line = {
    name: 'Sample ETF',
    symbol: 'VOO',
    symbolCurrency: 'USD',
    currency: 'USD',
    accountIds: ['ibkr'],
    perBuy: 400,
    every: 'month',
    day: 1,
  };
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [line] } })).ok()).toBeTruthy();
}

test('a plan line without an exchange rate leaves the month review unknown, never a known zero', async ({ page }) => {
  await planWithoutRate(page);
  await page.goto('/#/planning/month');
  const review = page.locator('.contribution-review');
  await expect(review).toContainText('Not known: no exchange rate for a line.');
  await expect(review).not.toContainText(/(€|EUR|SEK|kr)\s?0[.,]00/);
});

for (const width of [360, 390]) {
  test(`at ${width} px a missing rate’s reason wraps beside its status, never under it`, async ({ page }) => {
    await planWithoutRate(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/planning/month');
    const reasons = page.locator('.plan-comparison-reason').filter({ visible: true });
    await expect(reasons.first()).toBeVisible();
    for (const reason of await reasons.all()) {
      await expect(reason).toContainText('an exchange rate is missing');
      const chip = reason.locator('xpath=following-sibling::*[contains(@class,"plan-status")]');
      const [a, b] = [(await reason.boundingBox())!, (await chip.boundingBox())!];
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlap).toBeFalsy();
      expect(await reason.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    }
  });
}
