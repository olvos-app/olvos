// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investments → Activity: every source's activity in one list, by day, filtered by type and text.
import { expect, test } from './clock';
import { choose, chooseView, openHolding } from './controls';

test('the activity list joins every source by day and filters by type and text', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const card = page
    .getByRole('region', { name: 'Activity', exact: true })
    .or(page.locator('section.card', { has: page.getByRole('heading', { name: 'Activity', exact: true }) }));
  await expect(card.locator('.activity-day').first()).toBeVisible();
  const all = await card.locator('.activity-day li').count();
  expect(all).toBeGreaterThan(0);
  await expect(card).toContainText('Long-term portfolio');
  // The answer to the filter, not the list still on screen: some rows, all buys or sells, and those are what is shown.
  const answered = page.waitForResponse(
    response =>
      response.url().includes('/api/history') &&
      (response.request().postDataJSON()?.kinds ?? []).join() === 'TradeOpen,TradeClose',
  );
  await choose(card, 'Activity type', 'Buys & sells');
  const { rows } = (await (await answered).json()) as { rows: { kind: string }[] };
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter(row => !['TradeOpen', 'TradeClose'].includes(row.kind))).toEqual([]);
  await expect(card.locator('.activity-day li .activity-kind')).toHaveText(
    rows.map(row => (row.kind === 'TradeOpen' ? 'Buy' : 'Sell')),
  );
  await choose(card, 'Activity type', 'All');
  await card.getByRole('searchbox', { name: 'Search activity', exact: true }).fill('zzzz-nothing');
  await expect(card).toContainText('No activity matches.');
});

test('a typed price without a name takes it only from the same fund, never from another account sharing its code', async ({
  page,
}) => {
  const [a, b] = [
    { id: 'synthetic-pot-a', name: 'Pot A' },
    { id: 'synthetic-pot-b', name: 'Pot B' },
  ];
  const row = (account: { id: string; name: string }, extra: Record<string, string>) => ({
    kind: 'TradeOpen',
    description: 'Synthetic row',
    amount: '-20.00',
    accountId: account.id,
    accountName: account.name,
    symbol: 'SAME',
    ...extra,
  });
  // Saved before typed prices kept a name: only the code, as in records already on disk.
  const price = (account: { id: string; name: string }, currency: string, date: string) => ({
    ...row(account, { date, currency }),
    kind: 'Adjustment',
    amount: '0.00',
    unitPrice: '2.35',
  });
  const rows = [
    price(a, 'GBP', '2026-08-31'),
    price(b, 'GBP', '2026-08-30'),
    row(b, { date: '2026-08-20', currency: 'USD', name: 'Unrelated synthetic USD fund', quantity: '1', price: '20' }),
    row(a, { date: '2026-08-10', currency: 'GBP', name: 'Right synthetic GBP fund', quantity: '1', price: '20' }),
  ];
  await page.route('**/api/history', route => route.fulfill({ json: { total: rows.length, page: 0, pages: 1, rows } }));
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const card = page
    .getByRole('region', { name: 'Activity', exact: true })
    .or(page.locator('section.card', { has: page.getByRole('heading', { name: 'Activity', exact: true }) }));
  const items = card.locator('.activity-day li');
  await expect(items).toHaveCount(4);
  // Its own account and currency name it.
  await expect(items.nth(0).locator('strong')).toHaveText('Right synthetic GBP fund');
  // The other account holds SAME only in USD: its GBP price keeps the code rather than borrow that name.
  await expect(items.nth(1).locator('strong')).toHaveText('SAME');
  await expect(card).not.toContainText(/Unrelated synthetic USD fund[\s\S]*Unrelated synthetic USD fund/);
});

test('each kind of activity wears its own colour, and none of them is a gain’s or a loss’s', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const activity = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Activity', exact: true }) });
  await expect(activity.locator('.activity-kind').first()).toBeVisible();
  const kinds = await activity.locator('.activity-kind').evaluateAll(nodes =>
    nodes.map(node => {
      const style = getComputedStyle(node);
      return {
        kind: node.textContent,
        colour: style.getPropertyValue('--kind').trim(),
        text: style.color,
        behind: style.backgroundColor,
      };
    }),
  );
  const colourOf = (kind: string) => kinds.find(k => k.kind === kind)?.colour;
  for (const kind of new Set(kinds.map(k => k.kind))) {
    expect(new Set(kinds.filter(k => k.kind === kind).map(k => k.colour)).size).toBe(1);
  }
  expect(colourOf('Deposit')).toBeTruthy();
  expect(colourOf('Deposit')).not.toBe(colourOf('Dividend'));
  expect(colourOf('Buy')).not.toBe(colourOf('Dividend'));
  const reserved = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return [root.getPropertyValue('--positive').trim(), root.getPropertyValue('--negative').trim()];
  });
  const hues = await page.evaluate(
    names => names.map(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()),
    [...new Set(kinds.map(k => /var\((--[\w-]+)\)/.exec(k.colour)?.[1]).filter(Boolean))] as string[],
  );
  for (const hue of hues) expect(reserved).not.toContain(hue);
  for (const { text, behind } of kinds) expect(text).not.toBe(behind);
});

test('rows of the last filter are faded until the new ones come, and another holding starts on its own', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openHolding(page, 'MSFT');
  const other = new URL(page.url()).hash;
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Activity');
  const search = page.getByRole('searchbox', { name: 'Search activity', exact: true });
  await expect(search).toHaveValue('AAPL');
  await expect(page.locator('.activity-day').first()).toBeVisible();
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/history', async route => {
    await held;
    await route.continue();
  });
  const list = page.locator('.updating', { has: page.locator('.activity-day') });
  await expect(list).toHaveCount(0);
  await choose(page, 'Activity type', 'Buys & sells');
  await expect(list).toHaveCount(1);
  release();
  await expect(list).toHaveCount(0);
  await page.evaluate(hash => (location.hash = hash), other);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Microsoft');
  await choose(page, 'Holding sections', 'Activity');
  await expect(search).toHaveValue('MSFT');
});
