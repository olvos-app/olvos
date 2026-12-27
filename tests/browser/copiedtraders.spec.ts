// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An investor you copy keeps their own picture wherever a row names them, and Sources' actions fit a phone whole.
// One synthetic connection on the isolated test server; pictures are answered here, never fetched.
import { expect, type Page, test } from './clock';
import { choose, chooseView, removeSource, showWidgets } from './controls';
import { fitsWidth } from './setup';

const PICTURE = 'https://pictures.example.test/investor.png';
const DOT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
let connection = '';

async function post(page: Page, path: string, body: unknown) {
  const response = await page.request.post(`/api/${path}`, { data: body });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test.beforeEach(async ({ page }) => {
  const book = await (await page.request.get('/api/sources')).json();
  for (const c of book.connections) await removeSource(page, c.id);
  await post(page, 'workspace', { version: 1, demo: false, accounts: [], transactions: [] });
  const made = await post(page, 'sources/connect', {
    providerId: 'etoro',
    label: 'Synthetic portfolio',
    credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
  });
  connection = made.id;
  const preview = await post(page, 'sources/preview', { connectionId: connection });
  await post(page, 'sources/apply', {
    connectionId: connection,
    previewId: preview.id,
    accountId: 'new',
    fxMode: 'auto',
  });
});
test('the plan on Overview shows the picture of an investor you copy, as Planning does', async ({ page }) => {
  await post(page, 'plan/save', {
    currency: 'USD',
    lines: [
      {
        name: 'Sample investor',
        assetClass: 'Copy',
        perBuy: 75,
        every: 'month',
        day: 1,
      },
    ],
  });
  await page.route('**/api/settings', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), logos: true, logosForcedOff: false } });
  });
  // A copied portfolio as a source that gives pictures reports it.
  const investor = {
    name: 'Sample investor',
    copied: true,
    avatar: PICTURE,
    positions: 1,
    value: '50.00',
    invested: '40.00',
    pnl: '10.00',
    cash: '0.00',
  };
  await page.route('**/api/insights', async route => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const account of Object.values<{ portfolios: unknown[] }>(answer.accounts)) account.portfolios.push(investor);
    await route.fulfill({ response, json: answer });
  });
  await page.route('**/api/logo?*', route => route.fulfill({ contentType: 'image/png', body: DOT }));
  const picture = (where: string) => page.locator(where).locator(`img[src*="${encodeURIComponent(PICTURE)}"]`);
  await page.setViewportSize({ width: 390, height: 844 });
  await showWidgets(page, ['plan']);
  const row = page.locator('[data-widget="plan"] .plan-row', { hasText: 'Sample investor' });
  await expect(row).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await expect(picture('[data-widget="plan"]')).toHaveCount(1);
  // The amount stands on the name's line, at its end.
  const [name, amount] = await Promise.all([
    row.locator('.plan-row-what strong').boundingBox(),
    row.locator('.plan-row-action strong').boundingBox(),
  ]);
  expect(Math.abs(name!.y - amount!.y)).toBeLessThan(12);
  expect(amount!.x).toBeGreaterThan(name!.x + name!.width);
  await page.goto('/#/planning/month');
  await expect(picture('main').first()).toBeAttached();
});

test('on a phone Sources’ actions stand whole on the title’s line, and none needs scrolling to', async ({ page }) => {
  for (const [width, size] of [
    [360, 'Default'],
    [390, 'Default'],
    [360, 'Extra large'],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/settings/appearance');
    await choose(page, 'Text size', size);
    await page.goto('/#/sources');
    const head = page.locator('.page-head');
    for (const name of ['Sync all', 'Add a source', 'More actions']) {
      const box = (await head.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(box.x, `${name} at ${width} ${size}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} at ${width} ${size}`).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(
      await head.evaluate(e =>
        [e, ...e.querySelectorAll('*')].every(
          x => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).overflowX === 'visible',
        ),
      ),
    ).toBeTruthy();
    expect(await fitsWidth(page)).toBeTruthy();
  }
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Check saved data' }).click();
  await expect(page.getByRole('dialog', { name: 'Check saved data', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/#/settings/appearance');
  await choose(page, 'Text size', 'Default');
});

test('on a phone a portfolio’s name keeps its words, with its result under its value', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const account of Object.values<{ portfolios: unknown[] }>(answer.accounts)) {
      account.portfolios.push({
        name: 'SampleTraderTwo',
        copied: true,
        positions: 200,
        value: '30000.00',
        invested: '35000.00',
        pnl: '-5000.00',
        cash: '0.00',
      });
    }
    await route.fulfill({ response, json: answer });
  });
  for (const width of [360, 412]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/investments');
    await chooseView(page, 'Everything');
    const row = page.locator('.portfolios-table tbody tr', { hasText: 'SampleTraderTwo' });
    await row.scrollIntoViewIfNeeded();
    const name = row.locator('.primary-text');
    const lines = await name.evaluate(e => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return new Set([...range.getClientRects()].map(r => Math.round(r.top))).size;
    });
    expect(lines, String(width)).toBe(1);
    const [value, result] = [
      (await row.locator('td').nth(1).boundingBox())!,
      (await row.locator('td').nth(2).boundingBox())!,
    ];
    expect(result.y).toBeGreaterThanOrEqual(value.y + value.height - 1);
    // Both figures end on one line down the card.
    const ends = await row.locator('td').evaluateAll(cells =>
      cells.slice(1, 3).map(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return Math.round(Math.max(...[...range.getClientRects()].map(r => r.right)));
      }),
    );
    expect(Math.abs(ends[0]! - ends[1]!)).toBeLessThanOrEqual(1);
    expect(await fitsWidth(page)).toBeTruthy();
  }
});
