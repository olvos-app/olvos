// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets: search, watchlist, news, signals and live prices.
import { expect, type Page, test } from './clock';
import { choose as pickChoice } from './controls';

test('markets: find an asset as you type, open it, change the range, and come back to it later', async ({
  page,
  isMobile,
}) => {
  await page.goto('/#/markets');
  const search = page.getByRole('combobox', { name: 'Find an asset' });
  // On a touch screen the search waits for a tap, so no keyboard opens over the page.
  if (isMobile) await expect(search).not.toBeFocused();
  else await expect(search).toBeFocused();
  await search.fill('exon');
  const results = page.getByRole('listbox', { name: 'Find an asset results' });
  await expect(results.getByRole('option')).toHaveCount(2);
  await search.press('ArrowDown');
  await expect(results.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
  await search.press('ArrowUp');
  await search.press('Enter');
  await expect(page).toHaveURL(/#\/markets\/EXON\.DE$/);
  // The listing is the page's heading, with its latest dated quote.
  await expect(page.getByRole('heading', { name: 'Example Overnight Rate ETF', level: 1 })).toBeVisible();
  const price = page.getByRole('group', { name: 'Price', exact: true });
  // The day's feed quotes it at 93 (the chart's last close is 130): the card shows the feed's quote, whole.
  await expect(price.locator('.listing-price')).toHaveText('€93.00');
  await expect(price.locator('.listing-at')).not.toBeEmpty();
  // The range's change ends at that same price: 93 against the range's 100.
  await expect(page.locator('.range-change')).toContainText('-7.0% since Sep 20');
  await expect(page.getByRole('img', { name: /Between .*90.* and .*140/ })).toBeVisible();

  const dividends = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Dividends paid' }) });
  await expect(dividends).toContainText('Latest');
  await expect(dividends.getByRole('row').nth(1)).toContainText('2026');
  await expect(dividends.getByRole('row').nth(1)).toContainText('0.85');
  await pickChoice(page, 'Range', '5Y');
  await expect(page).toHaveURL(/range=5y/);
  await expect(page.locator('.range-change')).toContainText('since Sep 20');

  await search.fill('nothing like this');
  await expect(page.getByText('Nothing found for “nothing like this”.')).toBeVisible();
  await search.press('Escape');
  await expect(results).toHaveCount(0);

  await page.goto('/#/markets');
  const recent = page.getByRole('group', { name: 'Recent lookups' });
  await recent.getByRole('button', { name: 'EXON.DE', exact: true }).click();
  await expect(page).toHaveURL(/#\/markets\/EXON\.DE/);
  await recent.getByRole('button', { name: 'Forget EXON.DE' }).click();
  await expect(recent).toHaveCount(0);
});

test('a coin’s price streams live on Markets', async ({ page }) => {
  await page.goto('/#/markets/EXCN-EUR');
  const price = page.getByRole('group', { name: 'Price', exact: true });
  await expect(price).toContainText('Live');
  const first = await price.locator('.listing-price').textContent();
  await expect.poll(async () => price.locator('.listing-price').textContent(), { timeout: 5000 }).not.toBe(first);
});

test('on a phone a watched listing’s line keeps clear of its name', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/EXON.DE');
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Watching', exact: true })).toBeVisible();
  await page.goto('/#/markets');
  const row = page.getByRole('list', { name: 'Watchlist', exact: true }).getByRole('listitem');
  const line = row.getByRole('img', { name: /today, against the previous close/ });
  await expect(line).toBeVisible();
  // The name fits its column (a long word would run on under the line), and the line starts after it.
  const name = row.locator('.watch-open');
  expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  const box = (await name.boundingBox())!;
  expect((await line.boundingBox())!.x).toBeGreaterThanOrEqual(box.x + box.width - 1);
});

test('a listing can be watched from its page and shows on Markets with a price, until it is unwatched', async ({
  page,
}) => {
  await page.goto('/#/markets/EXON.DE');
  const watch = page.getByRole('button', { name: 'Watch', exact: true });
  await watch.click();
  await expect(page.getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/#/markets');
  const list = page.getByRole('list', { name: 'Watchlist', exact: true });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('EXON.DE');
  // The fixture's day runs from 100 down to 93.
  await expect(list).toContainText('93');
  await expect(list).toContainText('-7.0%');
  await expect(list.getByRole('img', { name: /today, against the previous close/ })).toBeVisible();
  await list.getByRole('button', { name: /EXON\.DE/ }).click();
  await expect(page).toHaveURL(/#\/markets\/EXON\.DE$/);
  await page.getByRole('button', { name: 'Watching', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Watch', exact: true })).toBeVisible();
  await page.goto('/#/markets');
  await expect(page.getByRole('list', { name: 'Watchlist', exact: true })).toHaveCount(0);
});

/** The group switch: buttons on a wide screen, a menu on a phone. */
async function chooseGroup(page: Page, name: string) {
  const menu = page.getByRole('combobox', { name: 'Markets', exact: true });
  const buttons = page.getByRole('group', { name: 'Markets', exact: true });
  await expect(menu.or(buttons)).toBeVisible();
  if (await menu.count()) {
    await menu.click();
    await page.getByRole('option', { name, exact: true }).click();
  } else {
    await buttons.getByRole('button', { name, exact: true }).click();
  }
}

test('markets today: indices, coins, commodities and currencies with the day’s move, each opening its page', async ({
  page,
}) => {
  await page.goto('/#/markets');
  const today = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Markets today' }) });
  const tiles = today.getByRole('list', { name: 'Indices' });
  await expect(tiles.getByRole('listitem')).toHaveCount(8);
  // An index is in points, not money: the fixture's S&P 500 ends its day at 93, from a previous close of 100.
  const sp = tiles.getByRole('button', { name: /S&P 500/ });
  await expect(sp).toContainText('93.00');
  await expect(sp).not.toContainText('$');
  await expect(sp).toContainText('-7.00%');
  await expect(sp.getByRole('img', { name: 'S&P 500 today, against the previous close' })).toBeVisible();
  // Each tile's picture (a flag here) is decorative: the name says it in words.
  await expect(tiles.locator('.market-glyph.flag')).toHaveCount(8);
  await expect(sp).toHaveAccessibleName(/^S&P 500/);
  expect(
    await tiles.locator('.market-tile').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth + 1)),
  ).toBeTruthy();
  await chooseGroup(page, 'Crypto');
  const coins = today.getByRole('list', { name: 'Crypto' });
  await expect(coins.getByRole('listitem')).toHaveCount(4);
  await expect(coins.getByRole('button', { name: /Ether/ })).toContainText('$93.00');
  await chooseGroup(page, 'Commodities');
  await expect(today.getByRole('button', { name: /^Gold/ }).locator('.market-glyph.element')).toHaveText('Au');
  await expect(today.locator('.market-glyph.fuel')).toHaveCount(3);
  await chooseGroup(page, 'Currencies and rates');
  await expect(today.getByRole('button', { name: /EUR\/USD/ }).locator('.market-glyph.pair svg')).toHaveCount(2);
  await expect(today.getByRole('button', { name: /US 10-year yield/ })).toContainText('107.00%');
  await today.getByRole('button', { name: /EUR\/USD/ }).click();
  await expect(page).toHaveURL(/#\/markets\/EURUSD%3DX|#\/markets\/EURUSD=X/);
  await expect(page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Markets today' }) })).toHaveCount(
    0,
  );
});

test('coming up for what you hold: results and dividend dates, soonest first, each opening its listing', async ({
  page,
}) => {
  await page.goto('/#/markets');
  const card = page
    .locator('.card')
    .filter({ has: page.getByRole('heading', { name: 'Coming up for what you hold' }) });
  const dates = card.getByRole('listitem');
  // The fixture's shares all announce the same days; coins have none.
  await expect(dates.first()).toContainText('Ex-dividend day');
  await expect(card.getByText('Results', { exact: true }).first()).toBeVisible();
  await expect(card).not.toContainText('BTC');
  await expect(dates).toHaveCount(3);
  // Only listings priced as themselves: the test server's quotes far from a saved value are taken for another listing.
  await expect(dates.first().getByRole('button')).toHaveCount(4);
  await dates.filter({ hasText: 'Results' }).getByRole('button', { name: 'AAPL', exact: true }).click();
  await expect(page).toHaveURL(/#\/markets\/AAPL/);
});

test('reopening Markets asks the server to read again: a kept answer never stands in for this visit’s reading', async ({
  page,
}) => {
  const asked = { news: [] as boolean[], signals: [] as boolean[] };
  let visit = 0;
  await page.route('**/api/markets/news', route => {
    const reading = route.request().postDataJSON()?.read === true;
    asked.news.push(reading);
    const title = reading ? `Synthetic story of visit ${visit}` : 'Synthetic kept story';
    return route.fulfill({
      json: {
        followed: 1,
        unread: 0,
        tones: [],
        items: [
          {
            title,
            publisher: 'wire.example',
            link: 'https://wire.example/1',
            at: new Date().toISOString(),
            tone: null,
            via: null,
            listing: 'SMPL',
            name: 'Sample Shares',
          },
        ],
      },
    });
  });
  await page.route('**/api/markets/signals/followed', route => {
    const reading = route.request().postDataJSON()?.read === true;
    asked.signals.push(reading);
    return route.fulfill({
      json: {
        followed: 12,
        unread: reading ? 12 - 8 * visit : 12,
        rows: [
          {
            symbol: 'SMPL',
            name: `Sample Shares v${reading ? visit : 0}`,
            asOf: '2026-10-19',
            stale: false,
            long: null,
            short: null,
            below: 0,
            depth: null,
            changed: [],
          },
        ],
      },
    });
  });
  // Any change sent to the server makes the app forget its kept reads, and Markets' own price lookups count as one:
  // held back here, so nothing but the reading requests themselves can bring a new answer.
  for (const lookup of ['spark', 'held', 'calendar']) {
    await page.route(`**/api/markets/${lookup}`, () => new Promise<void>(() => {}));
  }
  visit = 1;
  await page.goto('/#/markets');
  await expect(page.getByRole('link', { name: 'Synthetic story of visit 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sample Shares v1', exact: true })).toBeVisible();
  // Away and back by the address, within the time a kept read is served from memory.
  await page.evaluate(() => (location.hash = '#/overview'));
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  visit = 2;
  await page.evaluate(() => (location.hash = '#/markets'));
  await expect(page.getByRole('link', { name: 'Synthetic story of visit 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sample Shares v2', exact: true })).toBeVisible();
  expect(asked.news.filter(Boolean)).toHaveLength(2);
  expect(asked.signals.filter(Boolean)).toHaveLength(2);
});

test('Find an asset finds what you hold even when the price service finds nothing', async ({ page }) => {
  await page.route('**/api/markets/search', route =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [], online: true }) }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  // Real key presses: in WebKit, fill() now and then leaves this box focused without its text.
  const look = async (text: string) => {
    await page.getByRole('combobox', { name: 'Find an asset' }).focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(text);
  };
  await look('apple');
  const options = page.getByRole('option');
  await expect(options.first()).toContainText('AAPL');
  await expect(page.getByText('Nothing found')).toHaveCount(0);
  await look('zzzz');
  await expect(page.getByText(/Nothing found/)).toBeVisible();
});

test('a holding found by the search, and opened again from the recent ones, says where it trades', async ({ page }) => {
  const twin = { symbol: 'TWIN', name: 'Synthetic Twin', kind: 'Stock', exchange: 'XETR', currency: 'EUR' };
  await page.route('**/api/markets/watchlist', route => route.fulfill({ json: { items: [twin] } }));
  const hinted = /#\/markets\/TWIN\?exchange=XETR&currency=EUR$/;
  await page.goto('/#/markets');
  await page.getByRole('combobox', { name: 'Find an asset' }).fill('TWIN');
  await page.getByRole('option', { name: /TWIN/ }).first().click();
  await expect(page).toHaveURL(hinted);
  await page.goto('/#/markets');
  await page.locator('.recent-asset').getByRole('button', { name: 'TWIN', exact: true }).click();
  await expect(page).toHaveURL(hinted);
});
