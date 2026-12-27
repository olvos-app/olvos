// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The trade journal sums up the positions closed in the period.
import { expect, type Locator, test } from './clock';
import { chooseView } from './controls';

test('the trade journal shows the period’s closed positions in the Activity view', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Trade journal' }) });
  await expect(card).toContainText(/\d+ positions? closed this period/);
  await expect(card.locator('.stat').filter({ hasText: 'Realised result' })).toBeVisible();
  await expect(card.locator('.stat').filter({ hasText: 'Won' })).toContainText('%');
});

test('over a longer period the journal compares wins with losses, and lists only groupings that compare something', async ({
  page,
}) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  await page
    .getByRole('button', { name: /reporting dates$/ })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole('button', { name: 'All time', exact: true }).click();
  await page.getByRole('button', { name: 'Apply period', exact: true }).click();
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Trade journal' }) });
  await expect(card).toContainText('5 positions closed this period');
  // Three wins of 992.25 beside two losses of 160.60, in the sample's dollars: the ratios don't depend on the rate.
  const profit = card.locator('.journal-balance-part').filter({ hasText: 'Profit factor' });
  await expect(profit).toContainText('6.18 to 1');
  await expect(profit).toContainText('Won in all 3');
  await expect(profit).toContainText('Lost in all 2');
  await expect(card.locator('.journal-balance-part').filter({ hasText: 'Average win to average loss' })).toContainText(
    '4.12 to 1',
  );
  await expect(card.locator('.stat').filter({ hasText: 'Realised result' })).toContainText('on average');
  // Every sample position was held three months in one source: a single group is no comparison, so these lists
  // stay away.
  for (const name of ['Result by time held', 'Result by asset class', 'Result by source']) {
    await expect(card.getByRole('heading', { name, exact: true })).toHaveCount(0);
  }
});

/** A sale: a table row on a wide screen, a row that opens on a phone. */
const saleRow = (card: Locator, name: string) => card.locator('tr, .phone-rows li').filter({ hasText: name });

test('after you sold: what the price did after each sale, how often it was higher, and what is still unknown', async ({
  page,
}) => {
  const row = (name: string, soldOn: string, after: (number | null)[], latest: number | null, status = 'ready') => ({
    name,
    symbol: name.toUpperCase(),
    soldOn,
    status,
    after: { 30: after[0], 90: after[1], 365: after[2] },
    latest: latest === null ? null : { move: latest, date: '2026-10-19' },
  });
  // The server's figures are covered by tests/shared/investments/aftersale.test.mjs; this checks how they're shown.
  await page.route('**/api/journal/after', route =>
    route.fulfill({
      json: {
        waiting: 1,
        omitted: 3,
        summary: [
          { days: 30, known: 2, higher: 1, average: 1.9, compared: 2, ahead: 1 },
          { days: 90, known: 1, higher: 1, average: 18.2, compared: 0, ahead: 0 },
          { days: 365, known: 0, higher: 0, average: null },
        ],
        rows: [
          row('Synthetic Up', '2026-06-20', [9.8, 18.2, null], 22),
          row('Synthetic Down', '2026-08-02', [-6, null, null], -3.5),
          row('Synthetic Waiting', '2026-10-10', [null, null, null], null, 'waiting'),
          row('Synthetic Unknown', '2026-09-01', [null, null, null], null, 'missing'),
        ],
      },
    }),
  );
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'After you sold' }) });
  await expect(card).toContainText('What the price did after the 4 most recent sales in this period');
  await expect(card).toContainText(
    'Only the 4 most recent sales are followed and summed up here; 3 older sales in this period are left out.',
  );
  const summary = card.locator('.after-sale-summary').getByRole('listitem');
  await expect(summary).toHaveCount(2);
  await expect(summary.first()).toContainText('30 days on');
  await expect(summary.first()).toContainText('higher for 1 of 2');
  await expect(summary.first()).toContainText('average +1.9%');
  // The benchmark is MSCI World, the default.
  await expect(summary.first()).toContainText('ahead of MSCI World for 1 of 2');
  await expect(summary.nth(1)).not.toContainText('ahead of');
  const up = saleRow(card, 'Synthetic Up');
  await expect(up).toContainText('+9.8%');
  await expect(up).toContainText('+18.2%');
  await expect(up).toContainText('+22%');
  await expect(up.locator('td.num, dd').nth(2)).toHaveText('—');
  await expect(saleRow(card, 'Synthetic Down')).toContainText('-6%');
  await expect(saleRow(card, 'Synthetic Waiting')).toContainText('Prices are being fetched');
  await expect(saleRow(card, 'Synthetic Unknown')).toContainText('No prices for this one');
  await expect(card).toContainText('Prices for 1 sale are still being fetched');
  await expect(card).toContainText('not a verdict on the sale, and not financial advice.');
});

test('while prices are being fetched the card looks again, and shows them when they have arrived', async ({ page }) => {
  const row = (status: string, move: number | null) => ({
    name: 'Synthetic Late',
    symbol: 'LATE',
    soldOn: '2026-08-02',
    status,
    after: { 30: move, 90: null, 365: null },
    latest: move === null ? null : { move, date: '2026-10-19' },
  });
  const looks: unknown[] = [];
  await page.route('**/api/journal/after', route => {
    const look = route.request().postDataJSON()?.look;
    looks.push(look ?? 0);
    const ready = look !== undefined;
    return route.fulfill({
      json: {
        waiting: ready ? 0 : 1,
        summary: [{ days: 30, known: ready ? 1 : 0, higher: ready ? 1 : 0, average: ready ? 4.5 : null }],
        rows: [ready ? row('ready', 4.5) : row('waiting', null)],
      },
    });
  });
  // The card looks again twenty seconds on; here those seconds are two.
  await page.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = ((run: () => void, ms?: number) =>
      later(run, ms === 20_000 ? 2000 : ms)) as typeof window.setTimeout;
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'After you sold' }) });
  await expect(saleRow(card, 'Synthetic Late')).toContainText('Prices are being fetched');
  await expect(saleRow(card, 'Synthetic Late')).toContainText('+4.5%');
  await expect(card).not.toContainText('still being fetched');
  expect(looks).toEqual([0, 1]);
});

test('with no sales to follow, the after-you-sold card takes no room', async ({ page }) => {
  await page.route('**/api/journal/after', route => route.fulfill({ json: { waiting: 0, summary: [], rows: [] } }));
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  await expect(page.getByRole('heading', { name: 'Trade journal' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'After you sold' })).toHaveCount(0);
});

test('a losing month hangs below the zero line and a winning one rises above it', async ({ page }) => {
  await page.goto('/#/investments');
  await chooseView(page, 'Activity');
  await page
    .getByRole('button', { name: /reporting dates$/ })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole('button', { name: 'All time', exact: true }).click();
  await page.getByRole('button', { name: 'Apply period', exact: true }).click();
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Trade journal' }) });
  const track = card.locator('.month-track.signed').first();
  await expect(track).toBeVisible();
  const zero = await track.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.bottom - (parseFloat(getComputedStyle(el).getPropertyValue('--zero')) / 100) * box.height;
  });
  const loss = card.locator('.signed-slot > .down.below').first();
  const gain = card.locator('.signed-slot > .up').first();
  const [l, g] = [await loss.boundingBox(), await gain.boundingBox()];
  // The loss starts at the line and goes down; the gain ends at it and goes up.
  expect(Math.abs(l!.y - zero)).toBeLessThan(1.5);
  expect(Math.abs(g!.y + g!.height - zero)).toBeLessThan(1.5);
});
