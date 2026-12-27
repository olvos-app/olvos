// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Markets: what your holdings did today, as a map and as a list.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

type Quote = { price: number; previous?: number; stale?: boolean } | null;
/** Changes each held quote in an answer, by symbol, under both the names the answer keeps it by. */
function eachQuote(
  body: Record<'quotes' | 'byListing', Record<string, Quote>>,
  change: (s: string, q: Quote) => Quote,
) {
  for (const kept of [body.quotes, body.byListing]) {
    for (const [key, quote] of Object.entries(kept)) kept[key] = change(key.split('|')[0], quote);
  }
}

test('your holdings today: a map and a list of the day’s moves, with what they mean in money, each opening its page', async ({
  page,
}) => {
  // A wide screen opens on the map.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  await expect(card).toContainText(/\d+ of \d+ holdings with a price today/);
  await expect(card).toContainText('Today, about');
  // The fixture moves each listing by its symbol's length: AAPL up 7%, the coin's listing (BTC-USD) down 7%.
  const map = card.getByRole('group', { name: 'Holdings sized by value, tinted by today’s move' });
  await expect(map.getByRole('button').first()).toBeVisible();
  await card
    .getByRole('radio', { name: 'List' })
    .or(card.getByRole('button', { name: 'List', exact: true }))
    .first()
    .click();
  const rows = card.getByRole('listitem');
  await expect(rows.filter({ hasText: 'AAPL' })).toContainText('+7.00%');
  // Without a move it isn't among those that moved most: it's in the full list.
  await card.getByRole('button', { name: /^Show all/ }).click();
  // The fixture prices the coin near 100: far from what its source values it at, so it keeps its saved value and says
  // the price doesn't match, with no move.
  await expect(rows.filter({ hasText: 'BTC' })).toContainText('today’s price doesn’t match it');
  await expect(rows.filter({ hasText: 'BTC' })).not.toContainText('%');
  await expect(rows.first()).toContainText('+7.00%');
  await rows.filter({ hasText: 'BTC' }).getByRole('button').click();
  await expect(page).toHaveURL(/#\/markets\/BTC/);
  await expect(card).toHaveCount(0);
});

test('your holdings today on a phone: a list with every name first, the map one tap away, and the choice kept', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  const view = card.getByRole('group', { name: 'Show holdings as' });
  const map = card.getByRole('group', { name: 'Holdings sized by value, tinted by today’s move' });
  const rows = card.getByRole('listitem');
  // The test server prices every ticker near 100, so five come out far from their saved value: not their own price.
  await expect(card).toContainText('5 of 10 holdings with a price today');
  await expect(view.getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(map).toHaveCount(0);
  // A long list starts with the five that moved most, up or down; Show all brings every one.
  await expect(rows).toHaveCount(5);
  const more = card.getByRole('button', { name: 'Show all 10', exact: true });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await more.click();
  // Every priced holding reads with its name and its move, and opens its page.
  await expect(rows).toHaveCount(10);
  await card.getByRole('button', { name: 'Show fewer', exact: true }).click();
  await expect(rows).toHaveCount(5);
  await card.getByRole('button', { name: 'Show all 10', exact: true }).click();
  for (const row of await rows.all()) {
    await expect(row).toContainText(/[A-Z]{2,}/);
    await expect(row).toContainText(/[+-]\d+\.\d{2}%|today’s price doesn’t match it/);
    expect((await row.getByRole('button').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // What it is worth, then today's move.
    await expect(row.locator('.held-figures strong')).toHaveText(/^€[\d,]+\.\d{2}$/);
  }
  // Hidden amounts hide the values too, and bring them back.
  await page.locator('.topbar').getByRole('button', { name: 'Hide amounts', exact: true }).click();
  await expect(rows.first().locator('.held-figures strong')).not.toHaveText(/\d/);
  await page.locator('.topbar').getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(rows.first().locator('.held-figures strong')).toHaveText(/\d/);
  await view.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(map.getByRole('button').first()).toBeVisible();
  await expect(rows).toHaveCount(0);
  // Only the five with their own price are drawn: a rejected quote's move never colours a tile.
  await expect(map.locator('.held-tile')).toHaveCount(5);
  // Kept across a reload and a wider window, as other view choices are.
  await page.reload();
  await expect(map.getByRole('button').first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(map.getByRole('button').first()).toBeVisible();
  await view.getByRole('button', { name: 'List', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  // Back to the five that moved most after a reload.
  await expect(rows).toHaveCount(5);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('your holdings today on a phone in German: each row keeps its name, value and move in view', async ({ page }) => {
  const kept = (await (await page.request.get('/api/preferences')).json()).values ?? {};
  await page.request.post('/api/preferences', { data: { values: { ...kept, 'olvos-language': 'de' } } });
  await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Deine Positionen heute' }) });
  const rows = card.getByRole('listitem');
  await card.getByRole('button', { name: 'Alle 10 zeigen', exact: true }).click();
  await expect(rows).toHaveCount(10);
  const cramped = await card.locator('.held-row').evaluateAll(buttons =>
    buttons.flatMap(button => {
      const box = button.getBoundingClientRect();
      const name = button.querySelector('.held-name strong')!.getBoundingClientRect();
      const figures = [...button.querySelectorAll('.held-figures > *')].map(f => f.getBoundingClientRect());
      const inside = figures.every(f => f.left >= box.left && f.right <= box.right + 0.5);
      return name.width >= 32 && inside ? [] : [button.textContent];
    }),
  );
  expect(cramped).toEqual([]);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('your holdings today: a holding with no price today never takes a place among the five that moved most', async ({
  page,
}) => {
  // Every move small (a tenth of a percent), one holding without a price: the five are five that moved.
  await page.route('**/api/markets/held', async route => {
    const body = await (await route.fetch()).json();
    eachQuote(body, (symbol, quote) =>
      symbol === 'MSFT' || !quote ? null : { ...quote, previous: quote.price / 1.001 },
    );
    await route.fulfill({ json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  const rows = card.getByRole('listitem');
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: 'MSFT' })).toHaveCount(0);
  await card.getByRole('button', { name: /^Show all/ }).click();
  await expect(rows.filter({ hasText: 'MSFT' })).toHaveCount(1);
});

test('your holdings today on a phone: every saved holding is listed, its money from the quantity, a missing price as —', async ({
  page,
}) => {
  // A fund with a long name, which has to wrap at phone width.
  const long = 'Vanguard Total World Stock Index Fund Accumulating Shares Class';
  // And a ticker as long as a hand-added holding's may be.
  const ticker = 'KOLONGUNBROKENTICKER1234';
  await page.route('**/api/insights', async route => {
    const text = await (await route.fetch()).text();
    await route.fulfill({
      body: text.replaceAll('Vanguard S&P 500 ETF', long).replaceAll('"KO"', `"${ticker}"`),
      contentType: 'application/json',
    });
  });
  let drop: (symbol: string) => boolean = symbol => symbol === 'MSFT';
  await page.route('**/api/markets/held', async route => {
    const body = await (await route.fetch()).json();
    eachQuote(body, (symbol, quote) => {
      if (!quote || drop(symbol)) return null;
      // A plain move: 22 shares from 100 to 110, in the listing's own currency.
      if (symbol === 'AAPL') return { ...quote, price: 110, previous: 100 };
      // A price kept from earlier, while the service doesn't answer.
      return symbol === 'NVDA' ? { ...quote, stale: true } : quote;
    });
    await route.fulfill({ json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  const rows = card.getByRole('listitem');
  await card.getByRole('button', { name: 'Show all 10', exact: true }).click();
  await expect(rows).toHaveCount(10);
  const apple = rows.filter({ hasText: 'AAPL' });
  // Value and move come from the quantity and the quote: 22 × 110 against 22 × 10, in the reporting currency.
  const money = async (text: Promise<string>) => Number((await text).replace(/[^\d.-]/g, ''));
  const worth = await money(apple.locator('.held-figures strong').innerText());
  const made = await money(apple.locator('.held-move .num').innerText());
  expect(Math.abs(worth / made - 11)).toBeLessThan(0.01);
  await expect(apple).toContainText('+10.00%');
  // A price kept from earlier: the saved value with its date, nothing worked out from it.
  const nvidia = rows.filter({ hasText: 'NVDA' });
  await expect(nvidia).toContainText('value on Oct 20');
  await expect(nvidia.locator('.held-move')).toHaveText('— —');
  // Fewer holdings in the day's total than have a price: it says how many.
  await expect(card.locator('.held-summary')).toContainText(/from \d+ holdings/);
  // A long ticker wraps inside its row.
  const long24 = rows.filter({ hasText: ticker });
  expect(
    await long24.getByRole('button').evaluate(row => {
      const box = row.getBoundingClientRect();
      return [...row.querySelectorAll('.held-name strong, .held-figures > *')].every(part => {
        const r = part.getBoundingClientRect();
        return r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && part.scrollWidth <= part.clientWidth + 1;
      });
    }),
  ).toBeTruthy();
  // No price today: still listed, with its saved value said to be that, and no move.
  const microsoft = rows.filter({ hasText: 'MSFT' });
  await expect(microsoft.locator('.held-figures strong')).toHaveText(/^€[\d,]+\.\d{2}$/);
  await expect(microsoft).toContainText('value on Oct 20');
  await expect(microsoft.locator('.held-move')).toHaveText('— —');
  // The name wraps rather than being cut, and the day's line steps aside on a phone.
  await expect(card.locator('.held-line').first()).toBeHidden();
  const cut = await card
    .locator('.held-name small')
    .evaluateAll(names => names.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent));
  expect(cut).toEqual([]);
  await expect(rows.filter({ hasText: 'VOO' })).toContainText(long);

  // No prices at all: the list stays, without a map to choose.
  drop = () => true;
  await page.reload();
  await card.getByRole('button', { name: 'Show all 10', exact: true }).click();
  await expect(rows).toHaveCount(10);
  await expect(card.getByRole('group', { name: 'Show holdings as' })).toHaveCount(0);
  await expect(card).toContainText('value on Oct 20');
});

test('your holdings today: widening the window keeps the view the card opened with, and the focus on its row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  const first = card.getByRole('listitem').first().getByRole('button');
  await first.focus();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(card.getByRole('listitem')).toHaveCount(5);
  await expect(first).toBeFocused();
});

test.describe('in a region that writes other digits', () => {
  test.use({ locale: 'ar-EG' });
  test('your holdings today: hidden amounts cover every figure of the values and moves', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/markets');
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
    const values = card.locator('.held-figures strong');
    await card.getByRole('button', { name: /^Show all/ }).click();
    await expect(values).toHaveCount(10);
    // Shown, they are in the region's own digits, where the browser writes them so (WebKit keeps Latin ones here).
    const own = await page.evaluate(() => /[٠-٩]/.test(new Intl.NumberFormat(navigator.language).format(1)));
    if (own) await expect(values.first()).toHaveText(/[٠-٩]/);
    await page.locator('.topbar').getByRole('button', { name: 'Hide amounts', exact: true }).click();
    for (const figure of await card.locator('.held-figures strong, .held-move .num, .held-total').all()) {
      await expect(figure).not.toHaveText(/\p{Nd}/u);
    }
    await page.locator('.topbar').getByRole('button', { name: 'Show amounts', exact: true }).click();
  });
});

test('a quote rejected as another listing stays in the list but draws no move on the map', async ({ page }) => {
  await page.route('**/api/markets/held', async route => {
    const body = await (await route.fetch()).json();
    // AAPL's quote is a thousand times its saved value, as a quote for another unit would be.
    eachQuote(body, (symbol, quote) =>
      symbol === 'AAPL' && quote ? { ...quote, price: quote.price * 1000, previous: 1 } : quote,
    );
    await route.fulfill({ json: body });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  await card.getByRole('button', { name: /^Show all/ }).click();
  await expect(card.getByRole('listitem').filter({ hasText: 'AAPL' })).toHaveCount(1);
  await card
    .getByRole('radio', { name: 'Map' })
    .or(card.getByRole('button', { name: 'Map' }))
    .first()
    .click();
  const map = card.getByRole('group', { name: /Holdings sized by value/ });
  await expect(map.locator('.held-tile').first()).toBeVisible();
  await expect(map.locator('.held-tile', { hasText: 'AAPL' })).toHaveCount(0);
  await expect(map.locator('[aria-label^="AAPL "], [title^="Apple"]')).toHaveCount(0);
});
