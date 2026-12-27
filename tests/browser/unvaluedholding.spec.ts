// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding whose value today isn't known is listed with a dash, sorted last, and given no share of the portfolio.
import { expect, test } from './clock';
import { choose, chooseView, openInputs } from './controls';
import { fitsWidth } from './setup';

const holding = (key: string, value: string | null, invested: string, pnl: string | null) => ({
  key,
  symbol: key,
  name: `Example ${key.toLowerCase()} holding`,
  assetClass: 'Stock',
  isin: null,
  exchange: null,
  value,
  invested,
  pnl,
  positions: 1,
  portfolios: ['Direct'],
  strategies: ['direct'],
});

for (const width of [1280, 390]) {
  test(`a holding with no value today shows a dash and no share, at ${width} px`, async ({ page }) => {
    await page.route('**/api/insights', async route => {
      const data = await (await route.fetch()).json();
      const [first, ...rest] = Object.values(data.accounts) as { holdings: unknown[]; unvalued?: number }[];
      first.holdings = [holding('KNOWNA', '120.00', '100.00', '20.00'), holding('UNVALA', null, '500.00', null)];
      first.unvalued = 1;
      for (const account of rest) account.holdings = [];
      await route.fulfill({ json: data });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/investments');
    const table = page.locator('.holdings-table');
    const rows = table.locator('tbody tr');
    // Largest first (a hand-kept sample account is a row too), and the unknown one last, never at what was paid.
    await expect(rows.filter({ hasText: 'KNOWNA' })).toHaveCount(1);
    await expect(rows.last()).toContainText('UNVALA');
    await expect(rows.last().locator('td.right strong').first()).toHaveText('—');
    if (width === 1280) {
      // Ascending too, the unknown value stays last.
      const value = table.getByRole('columnheader', { name: 'Value' });
      await value.getByRole('button').click();
      if ((await value.getAttribute('aria-sort')) !== 'ascending') await value.getByRole('button').click();
      await expect(value).toHaveAttribute('aria-sort', 'ascending');
      await expect(rows.last()).toContainText('UNVALA');
    }
    expect(await fitsWidth(page)).toBeTruthy();
    // The allocation's shares say a holding is left out of them, rather than looking complete.
    await chooseView(page, 'Everything');
    await expect(page.getByText('1 holding has no value today, so it is left out of these shares.')).toBeVisible();
    await table.getByRole('button', { name: /^UNVALA/ }).click();
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Example unvala holding', level: 1 })).toBeVisible();
    await expect(main.locator('.holding-panel-top')).toContainText('value not known today');
    await expect(main.locator('.holding-panel-top')).not.toContainText('€500.00');
  });
}

test('the blended return says which holdings it leaves out', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    const [first, ...rest] = Object.values(data.accounts) as { holdings: unknown[]; unvalued?: number }[];
    first.holdings = [holding('KNOWNA', '120.00', '100.00', '20.00'), holding('UNVALA', null, '500.00', null)];
    first.unvalued = 1;
    for (const account of rest) account.holdings = [];
    await route.fulfill({ json: data });
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/planning/growth');
  // The plan's inputs fold away under their summary; the holdings box is among them.
  await openInputs(page);
  await page.getByText('Work out my return from my holdings').click();
  const list = page.locator('.holding-returns li');
  await expect(list.filter({ hasText: 'UNVALA' })).toContainText('value not known today');
  await expect(list.filter({ hasText: 'UNVALA' })).not.toContainText('0% of value');
  await expect(
    page.getByText('1 holding has no value today, so it doesn’t count in the blended return.'),
  ).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a holding with no exchange rate is listed with unknown cost, not dropped', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    const [first, ...rest] = Object.values(data.accounts) as { holdings: unknown[]; unvalued?: number }[];
    first.holdings = [
      holding('KNOWNA', '120.00', '100.00', '20.00'),
      { ...holding('NORATE', null, '0', null), invested: null },
    ];
    first.unvalued = 1;
    for (const account of rest) account.holdings = [];
    await route.fulfill({ json: data });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  const rows = page.locator('.holdings-table tbody tr');
  await expect(rows.last()).toContainText('NORATE');
  await expect(rows.last().locator('td.right strong').first()).toHaveText('—');
  await expect(rows.last()).not.toContainText('NaN');
});

test('every holding counts in the blended return and the first plan says what it leaves out', async ({ page }) => {
  await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } });
  let allUnknown = false;
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    const [first, ...rest] = Object.values(data.accounts) as { holdings: unknown[]; unvalued?: number }[];
    // Ten valued holdings and one with no value today; or, all with none.
    first.holdings = allUnknown
      ? [holding('UNVALA', null, '500.00', null), holding('UNVALB', null, '300.00', null)]
      : [
          ...Array.from({ length: 10 }, (_, i) =>
            holding(`HOLD${String.fromCharCode(65 + i)}`, `${1000 - i * 50}.00`, '100.00', `${900 - i * 50}.00`),
          ),
          holding('UNVALA', null, '500.00', null),
        ];
    first.unvalued = allUnknown ? 2 : 1;
    for (const account of rest) account.holdings = [];
    await route.fulfill({ json: data });
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await page.getByText('Work out my return from my holdings').click();
  // The eight largest are listed to edit; the other two count at the base return, and the unknown one is named.
  await expect(page.locator('.holding-returns li')).toHaveCount(8);
  await expect(page.getByText(/^2 smaller holdings count at your \d+(\.\d+)?%\.$/)).toBeVisible();
  await expect(
    page.getByText('1 holding has no value today, so it doesn’t count in the blended return.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Use .*% as my return$/ })).toBeVisible();

  // The first plan starts from the eight largest and says what it left out.
  await page.goto('/#/planning/month');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(
    'Started from your 8 largest holdings; 2 smaller ones aren’t in it. 1 holding has no value today, so it isn’t in it.',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Nothing valued: no blended return is offered as if it came from what you hold.
  allUnknown = true;
  await page.goto('/#/planning/growth');
  await page.reload();
  await openInputs(page);
  await page.getByText('Work out my return from my holdings').click();
  await expect(
    page.getByText('2 holdings have no value today, so they don’t count in the blended return.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Use .*% as my return$/ })).toHaveCount(0);
  await expect(page.getByText(/% blended$/)).toHaveCount(0);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('holdings worth nothing today offer no blended return; one worth something still does', async ({ page }) => {
  let withValue = false;
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    const [first, ...rest] = Object.values(data.accounts) as { holdings: unknown[]; unvalued?: number }[];
    first.holdings = [
      holding('ZEROA', '0.00', '100.00', '-100.00'),
      holding('UNVALA', null, '50.00', null),
      ...(withValue ? [holding('KNOWNA', '120.00', '100.00', '20.00')] : []),
    ];
    first.unvalued = 1;
    for (const account of rest) account.holdings = [];
    await route.fulfill({ json: data });
  });
  await page.setViewportSize({ width: 390, height: 900 });
  const open = async () => {
    await page.goto('/#/planning/growth');
    await page.reload();
    await openInputs(page);
    await page.getByText('Work out my return from my holdings').click();
  };
  await open();
  // Known to be worth nothing is not unknown: it stays listed at 0%, but there is nothing to weigh a return by.
  await expect(page.locator('.holding-returns li').filter({ hasText: 'ZEROA' })).toContainText('0% of value');
  await expect(page.getByText(/What you hold is worth nothing today/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Use .*% as my return$/ })).toHaveCount(0);
  await expect(page.getByText(/% blended$/)).toHaveCount(0);
  withValue = true;
  await open();
  await expect(page.getByText(/What you hold is worth nothing today/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Use .*% as my return$/ })).toBeVisible();
  await expect(page.getByText(/% blended$/)).toHaveCount(1);
});

test('a source’s position with no known cost shows its worth as its value, and one with no currency neither', async ({
  page,
}) => {
  const position = (symbol: string, extra: Record<string, unknown>) => ({
    externalId: symbol,
    symbol,
    name: `Example ${symbol.toLowerCase()} holding`,
    openedAt: '2026-10-01T00:00:00Z',
    direction: 'Long',
    quantity: '2',
    pnl: null,
    leverage: 1,
    currency: 'EUR',
    assetClass: 'Stock',
    ...extra,
  });
  await page.route('**/api/history', async route => {
    if (route.request().postDataJSON()?.kind !== 'positions') return route.fallback();
    const rows = [
      position('NOCOST', { invested: '120.00', investedIsValue: true }),
      position('NOCODE', { invested: null, currency: null }),
    ];
    await route.fulfill({ json: { total: 2, page: 0, pages: 1, rows } });
  });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/investments/ibkr');
    await choose(page, 'Source sections', 'Open positions');
    const row = (symbol: string) => page.locator('.positions-table tbody tr').filter({ hasText: symbol });
    await expect(row('NOCOST').locator('td.right strong')).toHaveText('€120.00');
    await expect(row('NOCODE').locator('td.right strong')).toHaveText('—');
    // The columns are quantity, invested, value and gain.
    if (width === 1280) await expect(row('NOCOST').locator('td').nth(2)).toHaveText('—');
    expect(await fitsWidth(page)).toBeTruthy();
    await page.goto('/#/overview');
  }
});
