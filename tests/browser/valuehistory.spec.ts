// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding's own value history, when no market chart is drawn for it.
import { expect, test } from './clock';
import { chartStyle, pickRange } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

test('with no market chart, the value history follows the price card’s range, not the page’s period', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  expect(
    (
      await page.request.post('/api/holdings/add', {
        data: {
          symbol: 'GB00EXAMPLE41',
          name: 'Example Range Fund',
          assetClass: 'Fund',
          currency: 'GBP',
          quantity: 10,
          price: 2,
          date: '2026-03-10',
        },
      })
    ).ok(),
  ).toBeTruthy();
  for (const [price, date] of [
    [2, '2026-03-10'],
    [3, '2026-08-31'],
  ] as const) {
    const priced = await page.request.post('/api/holdings/price', {
      data: { symbol: 'GB00EXAMPLE41', currency: 'GBP', price, date },
    });
    expect(priced.ok()).toBeTruthy();
  }
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
  );
  const asked: { from: string; to: string }[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/investment-history/derived')) asked.push(request.postDataJSON());
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Range Fund/ })
    .first()
    .click();
  const card = page.getByRole('region', { name: 'Price', exact: true });
  await expect(card.locator('.holding-history')).toBeVisible();
  // 1Y by default: the year back from today, which reaches the March buy whatever month the page shows.
  await expect.poll(() => asked.at(-1)?.from).toBeDefined();
  const today = asked.at(-1)!.to;
  const daysBack = (from: string) => Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000);
  expect(daysBack(asked.at(-1)!.from)).toBe(365);
  await card.getByRole('button', { name: '1M', exact: true }).click();
  await expect.poll(() => daysBack(asked.at(-1)!.from)).toBe(31);
  await pickRange(card, '5Y');
  await expect.poll(() => daysBack(asked.at(-1)!.from)).toBe(5 * 365);
  await expect(card.locator('.holding-history')).toBeVisible();
  await expect(card.locator('.holding-history h3')).not.toContainText('the last five years');
  // Max reads the same five years, the most kept here, and says so rather than look like all of it.
  await card.getByRole('button', { name: 'Max', exact: true }).click();
  await expect(card.locator('.holding-history h3')).toContainText('the last five years: the most kept here');
});

test('a value history missing one account names it, and says so when none has history', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const fund = { symbol: 'GB00EXAMPLE42', name: 'Example Coverage Fund', assetClass: 'Fund', currency: 'GBP' };
  for (const pot of [null, { name: 'Example Second Pot' }]) {
    const added = await page.request.post('/api/holdings/add', {
      data: { ...fund, quantity: 10, price: 2, date: '2026-03-10', ...(pot ? { pot } : {}) },
    });
    expect(added.ok()).toBeTruthy();
  }
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
  );
  // The two accounts' records of the fund are one holding, as a listed fund held at two brokers is.
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    for (const account of Object.values(data.accounts) as { holdings: { key: string; symbol: string }[] }[]) {
      for (const holding of account.holdings) if (holding.symbol === fund.symbol) holding.key = 'example-coverage-fund';
    }
    await route.fulfill({ json: data });
  });
  // One account has a value history; the other has none (or, later, can't be read).
  let mode: 'one' | 'none' | 'failing' | 'mixed' = 'one';
  let first: string | null = null;
  await page.route('**/api/investment-history/derived', route => {
    const { accountId, from, to } = route.request().postDataJSON();
    first ??= accountId;
    if ((mode === 'failing' || mode === 'mixed') && accountId !== first) {
      return route.fulfill({ status: 500, json: { error: 'Failed.' } });
    }
    if (mode === 'none' || mode === 'mixed' || accountId !== first) {
      return route.fulfill({ json: { status: 'unknown', reason: 'none', series: [], currency: 'GBP' } });
    }
    return route.fulfill({
      json: {
        status: 'known',
        reason: '',
        currency: 'GBP',
        series: [
          { date: from, value: '20.00', quantity: '10' },
          { date: to, value: '30.00', quantity: '10' },
        ],
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Coverage Fund/ })
    .first()
    .click();
  const card = page.getByRole('region', { name: 'Price', exact: true });
  const history = card.locator('.holding-history');
  await expect(history).toBeVisible();
  // The line is one account's: the other is named, and one account's units aren't given as the holding's.
  await expect(history.locator('.holding-history-left-out')).toContainText('Only part of it:');
  await expect(history.locator('h3')).not.toContainText('held now');
  mode = 'none';
  await card.getByRole('button', { name: '6M', exact: true }).click();
  // Several accounts, none with a history: they are named.
  await expect(history).toContainText('No value history from Added by hand, Example Second Pot yet');
  // Nothing to draw, one account with no history and one that couldn't be read: each reason names its account.
  mode = 'mixed';
  await card.getByRole('button', { name: '1M', exact: true }).click();
  await expect(history).toContainText(/No value history from \S.* yet/);
  await expect(history).toContainText(/Couldn’t read the value history from \S/);
  await expect(history.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  mode = 'failing';
  await pickRange(card, '5Y');
  await expect(history.locator('.holding-history-left-out')).toContainText('couldn’t be read');
  // Try again reads it afresh: now it answers, with no history of its own.
  mode = 'one';
  await history.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(history.locator('.holding-history-left-out')).toContainText('has no value history here');
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a value history converts each day at that day’s rate, and a day without one is unknown', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'US00EXAMPLE43',
      name: 'Example Rates Fund',
      assetClass: 'Fund',
      currency: 'USD',
      quantity: 10,
      price: 3,
      date: '2026-03-10',
    },
  });
  expect(added.ok()).toBeTruthy();
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
  );
  // Three days in dollars: the first with its own rate (1.2 to the euro), the second with no dollar rate that day, the
  // third at 1.5. Without dated rates (a server that keeps none) the line is at today's rates, and says so.
  let dated: boolean | 'none-in-dollars' = true;
  await page.route('**/api/investment-history/derived', route => {
    const { from, to } = route.request().postDataJSON();
    const middle = '2026-06-01';
    return route.fulfill({
      json: {
        status: 'known',
        reason: '',
        currency: 'USD',
        series: [
          { date: from, value: '30.00' },
          { date: middle, value: '30.00' },
          { date: to, value: '30.00' },
        ],
        ...(dated === 'none-in-dollars'
          ? { fx: { [from]: { EUR: '1' }, [middle]: { EUR: '1' }, [to]: { EUR: '1' } } }
          : dated
            ? {
                fx: {
                  [from]: { EUR: '1', USD: '1.2' },
                  [middle]: { EUR: '1' },
                  [to]: { EUR: '1', USD: '1.5' },
                },
              }
            : {}),
      },
    });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Rates Fund/ })
    .first()
    .click();
  const card = page.getByRole('region', { name: 'Price', exact: true });
  const history = card.locator('.holding-history');
  await expect(history).toBeVisible();
  await chartStyle(history, 'Table');
  const cells = history.locator('tbody tr td:first-of-type');
  await expect(cells).toHaveText(['€25.00', 'Unknown', '€20.00']);
  await expect(history.locator('h3')).not.toContainText('today’s exchange rates');
  dated = false;
  await card.getByRole('button', { name: '6M', exact: true }).click();
  await expect(history.locator('h3')).toContainText('at today’s exchange rates');
  // Rates kept for other currencies but never for dollars: today's rate, said so, rather than every day unknown.
  dated = 'none-in-dollars';
  await card.getByRole('button', { name: '1M', exact: true }).click();
  await expect(history.locator('h3')).toContainText('at today’s exchange rates');
  await expect(history.locator('tbody tr td:first-of-type').first()).not.toHaveText('Unknown');
});

for (const width of [1280, 390]) {
  test(`with no market prices and no history to draw, the card says so in a line, with no range, at ${width} px`, async ({
    page,
  }) => {
    await page.route('**/api/markets/chart', route =>
      route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/investments');
    await page.getByRole('button', { name: /^VOO/ }).first().click();
    const card = page.getByRole('region', { name: 'Price', exact: true });
    // The sample has no source to read a history from: said, not left blank.
    await expect(card.locator('.holding-history')).toContainText('No value history');
    await expect(card.getByRole('button', { name: '1Y', exact: true })).toHaveCount(0);
    if (width > 1000) {
      const panel = page.getByRole('complementary', { name: 'Your position', exact: true });
      const [chartBox, panelBox] = [(await card.boundingBox())!, (await panel.boundingBox())!];
      expect(chartBox.height).toBeLessThan(panelBox.height);
    }
  });
}

test('when every source says no period has a history, no range is offered', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE43',
      name: 'Example Quiet Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 10,
      price: 2,
      date: '2026-03-10',
    },
  });
  expect(added.ok()).toBeTruthy();
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
  );
  let everyRange = true;
  await page.route('**/api/investment-history/derived', async route => {
    // Slow, so the picker can be checked while the read is on its way.
    await new Promise(done => setTimeout(done, 800));
    await route.fulfill({
      json: { status: 'unknown', reason: 'none', series: [], currency: 'GBP', ...(everyRange ? { everyRange } : {}) },
    });
  });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Quiet Fund/ })
    .first()
    .click();
  const card = page.getByRole('region', { name: 'Price', exact: true });
  await expect(card).toContainText('Its prices are the ones you add');
  // Nor while the history is on its way (once the market prices have failed, the picker is the history's): a range
  // button shown even for a moment is noted.
  await page.evaluate(() => {
    const seen = window as unknown as { sawRange: boolean };
    const look = () =>
      [...document.querySelectorAll('.holding-chart button')].some(b => b.textContent?.trim() === '6M');
    seen.sawRange = look();
    new MutationObserver(() => {
      if (look()) seen.sawRange = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await expect(card.locator('.holding-history')).toContainText('No value history');
  await expect(card.getByRole('button', { name: '6M', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { sawRange: boolean }).sawRange)).toBe(false);
  // One period's answer alone (another might differ) keeps them.
  everyRange = false;
  await page.reload();
  await expect(card.locator('.holding-history')).toContainText('No value history');
  await expect(card.getByRole('button', { name: '6M', exact: true })).toBeVisible();
});

test('one known value followed by gaps is said in words, and the other periods stay to try', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  const added = await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE44',
      name: 'Example Sparse Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 10,
      price: 2,
      date: '2026-03-10',
    },
  });
  expect(added.ok()).toBeTruthy();
  await page.route('**/api/markets/chart', route =>
    route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
  );
  let reach: Record<string, boolean> = {};
  const asked: string[] = [];
  await page.route('**/api/investment-history/derived', route => {
    const { from } = route.request().postDataJSON();
    asked.push(from);
    // An old price that ages out: one value on the first day, then days nothing can value. From further back than
    // first asked there are two values a month apart, so a wider period has a line to draw.
    const wide = Date.parse(from) < Date.parse(asked[0]);
    const series = [0, 1, 2, 3].map(day => ({
      date: new Date(Date.parse(from) + day * (wide ? 30 : 1) * 86_400_000).toISOString().slice(0, 10),
      value: day === 0 ? '20.00' : wide && day === 1 ? '21.00' : null,
    }));
    return route.fulfill({ json: { status: 'partial', reason: '', series, currency: 'GBP', ...reach } });
  });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Sparse Fund/ })
    .first()
    .click();
  const card = page.getByRole('region', { name: 'Price', exact: true });
  await expect(card.locator('.holding-history')).toContainText(/One value so far: €?[0-9.,]+ on/);
  await expect(card.locator('.holding-history svg')).toHaveCount(0);
  // One value in this period isn't one value in all of them: a wider period may hold more.
  await expect(card.getByRole('button', { name: '6M', exact: true })).toBeVisible();
  // A wider period chosen (the card opens on a year): it asks from five years back and draws what that holds.
  const before = asked.length;
  await pickRange(card, '5Y');
  await expect.poll(() => asked.slice(before).at(-1) ?? '').toMatch(/^2021-10-/);
  await expect(card.locator('.holding-history svg').first()).toBeVisible();
  await expect(card.locator('.holding-history')).not.toContainText('One value so far');
  await pickRange(card, '1Y');
  await expect(card.locator('.holding-history')).toContainText('One value so far');
  // Only when the server says every period ends on today's one value do the ranges wait.
  reach = { oneDay: true };
  await page.reload();
  await expect(card.locator('.holding-history')).toContainText('One value so far');
  await expect(card.getByRole('button', { name: '6M', exact: true })).toHaveCount(0);
});

test('a fund kept by hand: one value in words with no ranges, and the line starts when it was bought', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await dialog.getByRole('button', { name: 'Can’t find it? Add a fund by name and ISIN' }).click();
  await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Example Pension Fund');
  await dialog.getByRole('textbox', { name: 'ISIN or code' }).fill('XS0000000001');
  await dialog.getByRole('button', { name: 'Use this fund' }).click();
  await dialog.getByRole('textbox', { name: 'How many' }).fill('120.5');
  await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2.34');
  await dialog.getByRole('button', { name: 'Add holding' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'XS0000000001, Example Pension Fund' }).first().click();
  const chart = page.locator('.holding-chart');
  await expect(chart).toContainText('Its prices are the ones you add with New price, in the menu beside Record a buy.');

  // A price the same day as the buy: one value, said in words, no line across a year.
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New price', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'New price', exact: true });
  await sheet.getByRole('textbox', { name: 'Price per unit' }).fill('2.70');
  await sheet.getByRole('button', { name: 'Save price' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(chart).toContainText(/One value so far: €325\.35 on Oct 20/);
  await expect(chart.getByRole('button', { name: '1M', exact: true })).toHaveCount(0);

  // An earlier buy: the line runs from the day it was bought, not from a year back.
  await page.getByRole('button', { name: 'Record a buy', exact: true }).click();
  const buy = page.getByRole('dialog', { name: 'Add a holding', exact: true });
  await buy.getByRole('textbox', { name: 'How many' }).fill('10');
  await buy.getByRole('textbox', { name: 'Price per unit' }).fill('2.30');
  await buy.getByLabel('Date', { exact: true }).fill('2026-10-01');
  await buy.getByRole('button', { name: 'Add holding' }).click();
  await expect(buy).toHaveCount(0);
  // A buy's own price isn't a saved price: the day it was bought is valued once a price for it is added.
  await expect(chart).toContainText('One value so far');
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New price', exact: true }).click();
  await sheet.getByRole('textbox', { name: 'Price per unit' }).fill('2.30');
  await sheet.getByLabel('Date', { exact: true }).fill('2026-10-01');
  await sheet.getByRole('button', { name: 'Save price' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(chart).not.toContainText('One value so far');
  await expect(chart.locator('.holding-history')).toContainText('Oct 1');
  await expect(chart.locator('.holding-history')).not.toContainText('2025');
});
