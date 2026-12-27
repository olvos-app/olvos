// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A value rebuilt from holdings says what it rests on and from when: the buy, a typed price, never the day it was
// worked out. Sample data only; the page's day is 20 Oct 2026.
import { expect, type Page, test } from './clock';
import { EMPTY, loadWorkspace } from './setup';

async function fund(page: Page, symbol: string, potName: string, pricedOn?: string) {
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol,
      name: `Example ${symbol}`,
      assetClass: 'Fund',
      currency: 'EUR',
      quantity: 10,
      price: 100,
      date: '2026-09-21',
      pot: { name: potName },
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();
  if (pricedOn) {
    const priced = await page.request.post('/api/holdings/price', {
      data: { symbol, currency: 'EUR', price: 110, date: pricedOn },
    });
    expect(priced.ok(), await priced.text()).toBeTruthy();
  }
}

test('each hand-kept value is dated by what it rests on, in both origin sheets', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await fund(page, 'XS00EXBOUGHT', 'Example bought pot');
  await fund(page, 'XS00EXTYPED', 'Example typed pot', '2026-10-10');
  await fund(page, 'XS00EXOLDTYPED', 'Example old typed pot', '2026-06-01');
  const accounts = (await (await page.request.get('/api/workspace')).json()).accounts as {
    name: string;
    source: Record<string, unknown>;
  }[];
  const sourceOf = (name: string) => accounts.find(a => a.name === name)!.source;
  expect(sourceOf('Example bought pot')).toMatchObject({ costSince: '2026-09-21', atCost: true });
  expect(sourceOf('Example typed pot')).toMatchObject({ typedAt: '2026-10-10' });
  expect(sourceOf('Example typed pot').costSince).toBeUndefined();
  expect(sourceOf('Example old typed pot')).toMatchObject({ typedAt: '2026-06-01' });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page
    .getByRole('button', { name: /^Values dated/ })
    .first()
    .click();
  const parts = page.getByRole('dialog', { name: 'What makes up your net worth' });
  const row = (name: string) => parts.getByRole('listitem').filter({ hasText: name });
  await expect(row('Example bought pot')).toContainText('At what was paid, Sep 21');
  await expect(row('Example bought pot')).not.toContainText('some holdings at what was paid');
  await expect(row('Example typed pot')).toContainText('Typed price, Oct 10');
  await expect(row('Example old typed pot')).toContainText('Typed price, not updated since Jun 1');
  // Nothing is dated by the day it was worked out.
  await expect(parts.getByRole('list')).not.toContainText('Oct 20');
  await parts.locator('.dialog-close').click();

  await page.goto('/#/investments');
  const link = page.getByRole('button', { name: /^Values dated/ }).first();
  await expect(link).toHaveText(/Values dated Jun 1 – Oct 10/);
  // Beside the figure, not only in the sheet: what is old, and what stands at its buy price.
  await expect(link).toContainText('1 not updated lately');
  await expect(link).toContainText('1 at what was paid');
  await link.click();
  const where = page.getByRole('dialog', { name: 'Where the figures come from' });
  const line = (name: string) => where.getByRole('row').filter({ hasText: name });
  await expect(line('Example bought pot')).toContainText('Sep 21');
  await expect(line('Example bought pot')).toContainText('At what was paid');
  await expect(line('Example typed pot')).toContainText('Oct 10');
  await expect(line('Example typed pot')).toContainText('Typed price');
});

test('a fresh typed price beside an old market one: the sheet names the market price as the old one', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  await fund(page, 'XS00EXBOTHKINDS', 'Example both kinds pot', '2026-10-18');
  // The pot also has a market price from a price link that stopped on Oct 1.
  await page.route('**/api/workspace', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    for (const account of body.accounts) {
      if (account.name === 'Example both kinds pot') account.source = { ...account.source, quotedAt: '2026-10-01' };
    }
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page
    .getByRole('button', { name: /^Values dated/ })
    .first()
    .click();
  const parts = page.getByRole('dialog', { name: 'What makes up your net worth' });
  const row = parts.getByRole('listitem').filter({ hasText: 'Example both kinds pot' });
  await expect(row).toContainText('Typed price, Oct 18');
  await expect(row).toContainText('a market price not updated since Oct 1');
  await expect(row).not.toContainText('Typed price, not updated since');
});
