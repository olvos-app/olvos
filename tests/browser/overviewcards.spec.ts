// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overview's default view: what was kept, the sheet with money in and out, and its cards, read from the sample and
// hidden with the amounts.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { amounts, openFlow, overviewView, showWidgets } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

const account = (id: string, name: string, extra = {}) => ({
  id,
  name,
  institution: 'Example',
  kind: 'Cash',
  currency: 'EUR',
  amount: '120.00',
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
  ...extra,
});

test('the default Overview shows money in and out, spending by category and the latest payments', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/overview');

  // What was kept, on the panel's foot, and its share; pressing it opens the tiles.
  const kept = page.locator('.kept-line');
  await expect(kept).toContainText('Kept');
  await expect(kept).toContainText('of money in');

  // The tiles: three figures, each bar saying what it is measured against.
  const tiles = await openFlow(page);
  await expect(tiles.locator('.flow-tile')).toHaveCount(3);
  await expect(tiles.locator('.flow-tile-name')).toHaveText(['Money in', 'Money out', 'Kept']);
  await expect(tiles.locator('.flow-tile-value').first()).toContainText(/\d/);
  await expect(tiles).toContainText('of money in');
  // A month still under way has nothing usual to be measured against, as on Cash flow; a finished one has.
  await expect(tiles).not.toContainText('of usual spending');
  await page.keyboard.press('Escape');
  await expect(kept).toBeFocused();
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(await openFlow(page)).toContainText('of usual spending');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Next period' }).first().click();

  // Where it sits: each part as a row, beside the line.
  const parts = page.locator('.hero-parts');
  await expect(parts.getByRole('heading', { name: 'Where it sits' })).toBeVisible();
  await expect(parts.locator('.hero-move')).not.toHaveCount(0);

  // The months: one pair of columns a month from the first with payments, and what this month kept.
  const flow = page.locator('[data-widget="moneyFlow"]');
  await expect(flow.getByRole('heading', { name: 'Money in and out' })).toBeVisible();
  // The panel says what this month kept, so the card doesn't say it again.
  await expect(flow).not.toContainText('kept this month');

  // Spending by category: the four largest as bars, the rest one press away, and the ring still to choose.
  const spending = page.locator('[data-widget="spending"]');
  await expect(spending.getByRole('heading', { name: 'Spending by category' })).toBeVisible();
  await expect(spending.locator('.legend-row')).toHaveCount(4);
  const more = spending.locator('.legend-more');
  await expect(more).toHaveText(/^\d+ more$/);
  await more.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => spending.locator('.legend-row').count()).toBeGreaterThan(4);
  await expect(more).toHaveText('Show fewer');
  await expect(more).toBeFocused();

  // The latest payments, newest first, each with its account and category.
  const payments = page.locator('[data-widget="payments"]');
  const rows = payments.locator('.payment-row:not(.held-shape *)');
  await expect(rows).toHaveCount(3);
  await expect(rows.first().locator('.payment-name small')).not.toBeEmpty();
  await expect(rows.first().locator('.payment-category')).not.toBeEmpty();
  await expect(rows.first().locator('.payment-amount')).toContainText(/\d/);

  // Key numbers: each drawing under its figure, inside its own column.
  const keys = page.locator('[data-widget="keys"]');
  const drawings = keys.locator('.stat:has(.stat-visual)');
  await expect(drawings).not.toHaveCount(0);
  for (const stat of await drawings.all()) {
    const visual = stat.locator('.stat-visual');
    const [figure, drawing] = await Promise.all([stat.locator('strong').boundingBox(), visual.boundingBox()]);
    expect(drawing!.y).toBeGreaterThanOrEqual(figure!.y + figure!.height - 1);
  }

  await amounts(page, 'Hide');
  // A bar or a share would give the size away.
  await expect(kept.locator('.kept-line-value')).not.toContainText(/\d/);
  await expect(kept).not.toContainText('%');
  await expect(kept.locator('.kept-line-bar')).toHaveCount(0);
  await expect(page.locator('.hero-share')).toHaveCount(0);
  await expect((await openFlow(page)).locator('.flow-tile-value').first()).not.toContainText(/\d/);
  await expect(tiles.locator('.flow-tile-bar')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(rows.first().locator('.payment-amount')).not.toContainText(/\d/);
});

test('the latest payments are the newest ones, as Cash flow lists them', async ({ page }) => {
  const workspace = demoWorkspace();
  // More than one read's worth in the month, so a wrong page would show.
  const template = workspace.transactions.find((t: { kind: string }) => t.kind === 'Expense');
  const extra = Array.from({ length: 14 }, (_, i) => ({
    ...template,
    id: `synthetic-${i}`,
    externalId: undefined,
    date: `2026-10-${String(i + 1).padStart(2, '0')}`,
    description: `Synthetic payment ${i + 1}`,
    merchant: undefined,
  }));
  await loadWorkspace(page, { ...workspace, transactions: [...workspace.transactions, ...extra] });
  const { rows } = await (
    await page.request.post('/api/transactions', {
      data: { from: '2026-10-01', to: '2026-10-31', page: 0, pageSize: 50 },
    })
  ).json();
  expect(rows.length).toBeGreaterThan(10);
  await page.goto('/#/overview');
  const names = page.locator('[data-widget="payments"] .payment-name strong');
  await expect(names).toHaveText(
    rows.slice(0, 3).map((row: { merchant?: string; description: string }) => row.merchant ?? row.description),
  );
});

test('on a phone the latest payments keep their amount on the name line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const row = page.locator('[data-widget="payments"] .payment-row:not(.held-shape *)').first();
  await row.scrollIntoViewIfNeeded();
  const [name, amount] = await Promise.all([
    row.locator('.payment-name strong').boundingBox(),
    row.locator('.payment-amount').boundingBox(),
  ]);
  expect(Math.abs(name!.y - amount!.y)).toBeLessThanOrEqual(2);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a payment without a rate leaves what was kept unknown, and says how many were left out', async ({ page }) => {
  await page.route(
    url => url.pathname === '/api/cashflow',
    async route => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, unconverted: 3 } });
    },
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/overview');
  await expect(page.locator('.kept-line-value')).toHaveText('Unknown');
  await expect(page.locator('.kept-line')).toContainText('3 payments without a rate left out');
  const tiles = await openFlow(page);
  await expect(tiles.locator('.flow-tile-value').nth(2)).toHaveText('Unknown');
  await expect(tiles.locator('.flow-tile-note')).toHaveText(Array(3).fill('3 payments without a rate left out'));
  await expect(tiles.locator('.flow-tile-bar')).toHaveCount(0);
});

test('a month with unknown figures stays in the chart, never read as a month without payments', async ({ page }) => {
  const month = (m: string, income: number | null, spending: number | null) => ({
    month: m,
    income,
    spending,
    usualIncome: null,
    usualSpending: null,
    ...(income === null ? { unconverted: 2 } : {}),
  });
  await page.route(
    url => url.pathname === '/api/cashflow/months',
    route => route.fulfill({ json: [month('2026-08', 0, 0), month('2026-09', null, null), month('2026-10', 100, 20)] }),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/overview');
  const flow = page.locator('[data-widget="moneyFlow"]');
  await expect(flow.getByText('Sep', { exact: true })).toBeVisible();
  await expect(flow.getByText('Oct', { exact: true })).toBeVisible();
  // The empty month before the first payment is before the history: it is not drawn.
  await expect(flow.getByText('Aug', { exact: true })).toHaveCount(0);
});

test("while another period loads, or fails, the last period's figures never stand under its name", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/overview');
  const kept = page.locator('.kept-line');
  const payments = page.locator('[data-widget="payments"]');
  await expect(kept.locator('.kept-line-value')).toContainText(/\d/);
  await expect(payments.locator('.payment-row:not(.held-shape *)').first()).toBeVisible();
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route(
    url => url.pathname === '/api/cashflow',
    async route => {
      await held;
      await route.fulfill({ status: 500, json: { error: 'Failed' } });
    },
  );
  await page.route(
    url => url.pathname === '/api/transactions',
    async route => {
      await held;
      await route.fulfill({ status: 500, json: { error: 'Failed' } });
    },
  );
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  // Loading: no amounts at all, and no rows from October.
  await expect(kept).toHaveAttribute('aria-busy', 'true');
  await expect(kept.locator('.kept-line-value')).not.toContainText(/\d/);
  await expect(payments.locator('.payment-row:not(.held-shape *)')).toHaveCount(0);
  release();
  // Failed: each says so and offers to try again.
  await expect(kept.getByRole('button', { name: /try again/i })).toBeVisible();
  await expect(payments.getByRole('button', { name: /try again/i })).toBeVisible();
  await expect(payments.locator('.payment-row:not(.held-shape *)')).toHaveCount(0);
});

test('on a phone a seven-figure month moves the tiles to two a row instead of shrinking its figures', async ({
  page,
}) => {
  await page.route(
    url => url.pathname === '/api/cashflow',
    async route => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, income: 1234567.89, spending: 234567.89, saved: 1000000 } });
    },
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/overview');
    const value = page.locator('.kept-line-value');
    await expect(value).toContainText('1,000,000');
    expect(await value.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    const tiles = await openFlow(page);
    await expect(tiles.locator('.flow-tile-value').first()).toContainText('1,234,567');
    const boxes = await tiles
      .locator('.flow-tile')
      .evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON() as DOMRect));
    expect(boxes[2].y, `${width}`).toBeGreaterThan(boxes[0].y + boxes[0].height - 1);
    for (const value of await tiles.locator('.flow-tile-value').all()) {
      // Never under the small text size, and whole inside its tile.
      expect(await value.evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(13);
      expect(await value.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
    }
    expect(await fitsWidth(page)).toBeTruthy();
  }
});

test('on a phone with large text a very long amount takes a row of its own, whole', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-text-size', 'large'));
  await page.route(
    url => url.pathname === '/api/cashflow',
    async route => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({
        json: { ...answer, income: 123456789012345.67, spending: 23456789012345.67, saved: 100000000000000 },
      });
    },
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const tiles = await openFlow(page);
  await expect(tiles).toHaveAttribute('data-size', 'longest');
  await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
  const lefts = await tiles.locator('.flow-tile').evaluateAll(els => els.map(e => e.getBoundingClientRect().left));
  expect(new Set(lefts.map(Math.round)).size).toBe(1);
  for (const value of await tiles.locator('.flow-tile-value').all()) {
    expect(await value.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
  }
});

test('on a phone a payment’s long category ends in dots beside its date, never over it', async ({ page }) => {
  await page.route(
    url => url.pathname.startsWith('/api/transactions'),
    async route => {
      const answer = await (await route.fetch()).json();
      const rows = answer.rows?.map((row: object) => ({
        ...row,
        category: 'Repairs and maintenance of the house by the lake and its garden',
      }));
      await route.fulfill({ json: rows ? { ...answer, rows } : answer });
    },
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/overview');
    const row = page.locator('[data-widget="payments"] button.payment-row').first();
    await expect(row.locator('.payment-category')).toContainText('Repairs and maintenance');
    const [date, category, inside] = await row.evaluate(e => {
      const box = (el: Element) => el.getBoundingClientRect().toJSON() as DOMRect;
      return [box(e.querySelector('.payment-date')!), box(e.querySelector('.payment-category')!), box(e)];
    });
    expect(date.width, `${width}`).toBeGreaterThan(10);
    expect(category.left, `${width}`).toBeGreaterThan(date.right - 0.5);
    expect(category.right, `${width}`).toBeLessThan(inside.right + 0.5);
    // Too long for the row: its words shorten, and the colour beside them stays.
    const words = row.locator('.payment-category > span');
    expect(await words.evaluate(e => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow)).toBe(
      'ellipsis',
    );
    expect(await fitsWidth(page)).toBeTruthy();
  }
});

test('a chart range shows the keyboard’s ring inside the track, never clipped by it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const range = page.getByRole('group', { name: 'Chart range', exact: true });
  const button = range.getByRole('button').first();
  // Focused, then a key pressed, as a keyboard user arrives: the browser shows its ring.
  await button.focus();
  await page.keyboard.press('Shift');
  const ring = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const style = getComputedStyle(el);
    return { inRange: Boolean(el.closest('.segmented.quiet')), style: style.outlineStyle, offset: style.outlineOffset };
  });
  expect(ring.inRange).toBe(true);
  expect(ring.style).toBe('solid');
  expect(parseFloat(ring.offset)).toBeLessThan(0);
});

test('on a phone the period moves into the top bar once its own row scrolls away, and still opens there', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['overview', 'cash-flow']) {
    await page.goto(`/#/${path}`);
    const own = page.locator('.page-period');
    const inBar = page.locator('.topbar .bar-period');
    await expect(own).toBeVisible();
    // At the top the page's own row is there, and the bar has none.
    await expect(inBar).toBeHidden();
    await page.evaluate(() => scrollTo(0, 900));
    await expect(inBar).toBeVisible();
    await expect(inBar).toContainText((await own.locator('.date-range-trigger > span').textContent())!);
    expect(await fitsWidth(page)).toBeTruthy();
    // It opens the same choices, right there.
    await inBar.locator('.date-range-trigger').click();
    await expect(page.getByRole('dialog', { name: 'Reporting period' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Reporting period' })).toHaveCount(0);
    // Closed, it hands focus back to the bar's button, the page where it was.
    await expect(inBar.locator('.date-range-trigger')).toBeFocused();
    // Back at the top, the bar lets it go again.
    await expect(async () => {
      await page.evaluate(() => scrollTo(0, 0));
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }).toPass();
    await expect(inBar).toBeHidden();
  }
  // A wide screen keeps its period where it always was.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => scrollTo(0, 900));
  await expect(page.locator('.topbar .bar-period')).toBeHidden();
});

test('on a phone the period opens as a sheet, every choice a finger tall, applied with Apply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const trigger = page.locator('.page-period .date-range-trigger');
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Reporting period' });
  await expect(sheet).toBeVisible();
  for (const choice of await sheet.locator('.date-presets button').all()) {
    expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(sheet.locator('.date-presets button.active')).toHaveCount(1);
  const before = await trigger.textContent();
  await sheet.getByRole('button', { name: 'Last 30 days' }).click();
  await sheet.getByRole('button', { name: 'Apply period' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(trigger).not.toHaveText(before!);
  await expect(trigger).toBeFocused();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('overview: the milestones widget shows progress to the next round amount and the ones reached', async ({
  page,
}) => {
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Customise overview' })
    .getByRole('button', { name: 'Net worth milestones', exact: true })
    .click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const widget = page.locator('[data-widget="milestones"]');
  await expect(widget.getByRole('progressbar', { name: /^Towards / })).toBeVisible();
  // Which milestones were reached depends on the recorded history; the unit tests cover that.
  await expect(widget.getByText(/to go/)).toBeVisible();
});

test('overview: with too few recorded months, the milestones read the line the Overview draws', async ({ page }) => {
  // An account with no past values stops the monthly rebuild: only this month is recorded.
  await page.route('**/api/reports/months', route =>
    route.fulfill({
      json: {
        currency: 'EUR',
        rows: [{ month: '2026-10', date: '2026-10-20', netWorth: 1000, saved: null, rebuilt: false, running: true }],
        unknown: ['Sample Card'],
      },
    }),
  );
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Customise overview' })
    .getByRole('button', { name: 'Net worth milestones', exact: true })
    .click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const widget = page.locator('[data-widget="milestones"]');
  await expect(widget.getByRole('progressbar', { name: /^Towards / })).toBeVisible();
  await expect(widget.getByText('Needs two months of net worth')).toHaveCount(0);
});

test('overview: net worth in a year draws the record, then a dashed estimate with its range and assumptions', async ({
  page,
}) => {
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Customise overview' })
    .getByRole('button', { name: 'Net worth in a year', exact: true })
    .click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const widget = page.locator('[data-widget="outlook"]');
  await expect(widget).toContainText(/About .* \(an estimate\)/);
  const legend = widget.locator('.plot-legend');
  await expect(legend).toContainText('Recorded');
  await expect(legend).toContainText('Estimate');
  await expect(legend).toContainText(/Range at \d+–\d+% a year/);
  await expect(widget.getByText(/invested at \d+–\d+%/)).toBeVisible();
  const before = await widget.locator('.card-head p').first().textContent();
  const year = await page.evaluate(() => new Date().getFullYear() + 1);
  const saved = await page.request.post('/api/planning/events/save', {
    data: { name: 'A home', kind: 'once', year, years: 1, amount: 50000, currency: 'EUR' },
  });
  expect(saved.ok()).toBeTruthy();
  await page.reload();
  await expect(widget.locator('.outlook-facts')).toContainText(/invested at \d+–\d+% and A home$/);
  await expect(widget.locator('.card-head p').first()).not.toHaveText(before ?? '');
});

test('Overview’s year ahead and independence wait for the average month too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  for (const path of ['cashflow/months', 'plan']) {
    await page.route(`**/api/${path}`, async route => {
      await held;
      await route.fallback();
    });
  }
  await showWidgets(page, ['fire', 'outlook']);
  const outlook = page.locator('[data-widget="outlook"]');
  const fire = page.locator('[data-widget="fire"]');
  await expect(outlook.getByRole('heading', { name: 'Net worth in a year' })).toBeVisible();
  await expect(outlook).not.toContainText('(an estimate)');
  await expect(outlook).not.toContainText('a month saved');
  await expect(outlook.locator('.time-chart')).toHaveCount(0);
  await expect(fire).not.toContainText('All your spending');
  release();
  await expect(outlook).toContainText('(an estimate)');
  await expect(fire).toContainText('All your spending');
});

test('the year ahead waits for the life events, and says when they can’t be read', async ({ page }) => {
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let failing = true;
  await page.route('**/api/planning/events', async route => {
    await held;
    await (failing ? route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }) : route.fallback());
  });
  const months = page.waitForResponse('**/api/cashflow/months');
  await showWidgets(page, ['outlook']);
  await months;
  const outlook = page.locator('[data-widget="outlook"]');
  await expect(outlook.locator('.card-body')).toBeVisible();
  await expect(outlook).not.toContainText('(an estimate)');
  release();
  await expect(outlook.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(outlook).not.toContainText('(an estimate)');
  failing = false;
  await outlook.getByRole('button', { name: 'Try again' }).click();
  await expect(outlook).toContainText('(an estimate)');
});

test('risk names what couldn’t be checked before what is healthy', async ({ page }) => {
  const check = (id: string, over = {}) => ({
    id,
    title: `Synthetic ${id}`,
    detail: `About ${id}`,
    look: false,
    unknown: false,
    ...over,
  });
  await page.route('**/api/risk', async route => {
    const real = await (await route.fetch()).json();
    const unknown = { unknown: true };
    const checks = [
      check('one'),
      check('two'),
      check('three', unknown),
      check('four', unknown),
      check('five', unknown),
    ];
    await route.fulfill({ json: { ...real, checks } });
  });
  await showWidgets(page, ['risk']);
  const risk = page.locator('[data-widget="risk"]');
  await expect(risk.locator('.risk-checks li')).toHaveCount(2);
  await expect(risk.locator('.risk-checks')).toContainText('Synthetic three');
  await expect(risk.locator('.risk-checks')).toContainText('Synthetic four');
  await expect(risk).toContainText('1 more couldn’t be checked');
});

test('no preset view repeats the hero’s money in and out or the runway beside Key numbers', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-detail', 'advanced'));
  await page.goto('/#/overview');
  const pick = async (name: string) => {
    const combo = page.getByRole('combobox', { name: 'Overview view', exact: true });
    const group = page.getByRole('group', { name: 'Overview view', exact: true });
    await expect(combo.or(group)).toBeVisible();
    if (await combo.count()) {
      await combo.click();
      await page.getByRole('option', { name, exact: true }).click();
    } else {
      await group.getByRole('button', { name, exact: true }).click();
    }
  };
  await pick('Planning');
  await expect(page.locator('[data-widget="keys"]')).toBeVisible();
  await expect(page.locator('[data-widget="runway"]')).toHaveCount(0);
  await pick('Spending');
  await expect(page.locator('[data-widget="moneyFlow"]')).toBeVisible();
  await expect(page.locator('[data-widget="cashflow"]')).toHaveCount(0);
});

test('a period with no payments says so once, not as three tiles of zeros', async ({ page }) => {
  const workspace = {
    version: 1,
    demo: false,
    accounts: [account('wallet', 'Wallet')],
    transactions: [
      {
        id: 'sep',
        accountId: 'wallet',
        date: '2026-09-10',
        description: 'Groceries',
        amount: '40.00',
        currency: 'EUR',
        kind: 'Expense',
        category: 'Groceries',
      },
    ],
  };
  await loadWorkspace(page, workspace);
  await page.goto('/#/overview');
  await expect(page.locator('.kept-line')).toContainText('No payments');
  await expect(page.locator('.kept-line')).not.toContainText('€0.00');
});

test('Overview rows open what they show: a coin, a debt, a payment', async ({ page }) => {
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  const card = (title: string) =>
    page
      .locator('.widget, .card')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
      .first();

  // Its total is the coins only: the account's cash beside them is in the account's own value.
  await expect(card('Crypto')).toContainText(/in coins, across 1 source/);
  await card('Crypto').locator('button.list-row').first().click();
  await expect(page).toHaveURL(/#\/investments\/holding/);

  await page.goBack();
  await card('Debts').locator('button.list-row').first().click();
  await expect(page).not.toHaveURL(/#\/overview/);

  await page.goBack();
  await card('Latest payments').locator('button.payment-row').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Key numbers each explain themselves, and a loss in What moved your investments is named Lost', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  const keys = page.locator('.key-numbers');
  for (const name of ['Savings rate', 'Monthly spending', 'Cash runway', 'Debt to assets']) {
    await expect(keys.getByRole('button', { name: `What is ${name}?` })).toBeVisible();
  }
  // The sample's investments lost value over the period: the row names a loss, not what was earned.
  const change = page.locator('.explain-row', { hasText: /^(Earned|Lost)/ }).first();
  await expect(change).toBeVisible();
  const text = (await change.textContent())!;
  expect(text.startsWith('Lost')).toBe(/[-−]/.test(text));
});

test('Net worth in a year says where its monthly saving comes from', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await overviewView(page, 'Everything');
  const card = page
    .locator('.widget, .card')
    .filter({ has: page.getByRole('heading', { name: 'Net worth in a year', exact: true }) })
    .first();
  await expect(card).toContainText(/a month (saved|invested) \((set in Planning|your monthly plan|a usual month)\)/);
});

test('a tile’s ring draws its whole track, so it reads as a share and not as loading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  const track = page.locator('.mini-ring .mini-track').first();
  await expect(track).toBeAttached();
  const look = await track.evaluate(e => {
    const style = getComputedStyle(e);
    return { width: Number(e.getAttribute('stroke-width')), stroke: style.stroke };
  });
  expect(look.width).toBeGreaterThanOrEqual(7);
  // A track a reader can see: not the near-invisible tint of a thin spinner.
  const alpha = Number(/,\s*([\d.]+)\)$/.exec(look.stroke)?.[1] ?? 1);
  expect(alpha).toBeGreaterThanOrEqual(0.25);
});

test('Where it sits says its changes count from the same day as the net worth change', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const since = page.locator('.hero-since');
  await expect(since).toContainText('since');
  const date = (await since.innerText()).replace(/^since\s*/, '');
  await expect(page.locator('.hero-parts-since')).toHaveText(`Changes since ${date}`);
});
