// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A listing's public facts, on Markets and on the holding's page.
import { expect, test } from './clock';
import { amounts } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`public market facts fit a 390px ${colorScheme} phone and hide money without hiding ratios`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/#/markets/SMPL');
    const facts = page.getByRole('region', { name: 'Key facts', exact: true });
    await expect(facts.getByText('P/E, trailing', { exact: true })).toBeVisible();
    await expect(facts).toContainText('21.5');
    await expect(facts).toContainText('2.5%');
    await expect(facts).toContainText('Industrials');
    await expect(facts.getByRole('link', { name: 'Business website' })).toHaveAttribute(
      'href',
      'https://example.com/business',
    );
    await expect(facts).toContainText('Yahoo Finance');
    await expect(facts.getByText('Expense ratio', { exact: true })).toHaveCount(0);
    await expect(facts.getByText('Maximum supply', { exact: true })).toHaveCount(0);
    await expect(facts).toContainText('Next results');
    await expect(facts).toContainText('Ex-dividend date');
    const quarters = facts.locator('.earnings-rows li');
    await expect(quarters).toHaveCount(2);
    await expect(quarters.nth(1)).toContainText(/[-−]7\.7%/);
    await expect(quarters.nth(1).getByRole('img')).toHaveAttribute('aria-label', /estimate .+, reported .+/);
    await facts.getByRole('button', { name: 'Show as a table' }).click();
    const earnings = facts.getByRole('table');
    await expect(earnings.getByRole('row')).toHaveCount(3);
    await expect(earnings.getByRole('row').nth(2)).toContainText(/[-−]7\.7%/);
    await facts.getByRole('button', { name: 'Show as rows' }).click();
    await expect(facts).toContainText('14 analysts: buy');
    await expect(facts.getByRole('img', { name: /^Price targets from .+ to .+, average .+/ })).toBeVisible();
    await facts.getByRole('button', { name: 'What is P/E, trailing?' }).click();
    await expect(page.getByText('Price divided by the last year’s earnings per share.')).toBeVisible();
    await page.keyboard.press('Escape');
    await facts.getByRole('button', { name: 'More', exact: true }).click();
    await expect(facts.getByRole('button', { name: 'Less', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => fitsWidth(page)).toBe(true);
    await amounts(page, 'Hide');
    await expect(facts.locator('.stat').filter({ hasText: 'Market cap' })).toContainText('•••••');
    await expect(facts.getByRole('img', { name: /^Price targets from/ })).toHaveAttribute('aria-label', /•••/);
    await expect(facts).toContainText('21.5');
    await expect(facts).toContainText('2.5%');
    await expect.poll(() => fitsWidth(page)).toBe(true);
  });
}

test('fund, bond fund, coin and empty listing show only the provider figures available for each', async ({ page }) => {
  await page.goto('/#/markets/EXON.DE');
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  await expect(facts).toContainText('Expense ratio');
  await expect(facts).toContainText('0.2%');
  await expect(facts).toContainText('Sample Shares Inc.');
  const topHoldings = facts.locator('.market-weights').first();
  await expect(topHoldings.locator('.identity')).not.toHaveCount(0);
  await expect(topHoldings.locator('.identity .avatar').first()).toBeVisible();
  await expect(facts.getByRole('heading', { name: /^Sector weights/ })).toBeVisible();
  await expect(facts.getByText('Duration', { exact: true })).toHaveCount(0);
  await expect(facts.getByText('Analyst views', { exact: true })).toHaveCount(0);
  await expect(facts.getByRole('table')).toHaveCount(0);
  await page.goto('/#/markets/EXON.MI');
  await expect(facts).toContainText('Duration');
  await expect(facts).toContainText('6.5 years');
  await page.goto('/#/markets/EXCN-EUR');
  await expect(facts).toContainText('Circulating supply');
  await expect(facts.getByText('P/E, trailing', { exact: true })).toHaveCount(0);
  await page.goto('/#/markets/EMPTY');
  await expect(facts).toContainText('No public facts available for this listing.');
  await expect(facts.locator('.stat')).toHaveCount(0);
});

test('a held listing opens its details and those details lead directly back to market facts', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/markets/EXON.DE');
  await page.getByRole('button', { name: 'Add to my holdings' }).click();
  const add = page.getByRole('dialog', { name: 'Add a holding' });
  await expect(add.getByRole('textbox', { name: 'Price per unit' })).toHaveValue('130');
  await add.getByRole('textbox', { name: 'How many' }).fill('10');
  await add.getByRole('button', { name: 'Add holding' }).click();
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: /^You hold/ }).click();
  await expect(page).toHaveURL(/#\/investments\/holding/);
  await page
    .getByRole('button', { name: /Open in Markets/ })
    .or(page.getByRole('link', { name: /Open in Markets/ }))
    .first()
    .click();
  await expect(page).toHaveURL(/#\/markets\/EXON\.DE/);
  await expect(page.getByRole('region', { name: 'Key facts', exact: true })).toContainText('Expense ratio');
});

test('a holding’s key facts draw the year’s range with today’s price on it', async ({ page }) => {
  const points = Array.from({ length: 60 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10),
    close: 500 + i,
  }));
  await page.route('**/api/markets/chart', route =>
    route.fulfill({
      json: {
        symbol: 'VOO',
        name: 'VOO',
        exchange: null,
        kind: 'ETF',
        currency: 'USD',
        price: 540,
        start: 500,
        yearHigh: null,
        yearLow: null,
        at: points.at(-1)!.date,
        points,
      },
    }),
  );
  await page.route('**/api/markets/facts', route =>
    route.fulfill({
      json: {
        data: {
          symbol: 'VOO',
          source: 'Synthetic',
          kind: 'ETF',
          currency: 'USD',
          epsCurrency: null,
          asOf: '2026-10-20',
          metrics: { yearLow: 480, yearHigh: 580, expenseRatio: 0.0003 },
          sector: null,
          industry: null,
          country: null,
          employees: null,
          summary: null,
          website: null,
          category: null,
          inceptionDate: null,
          holdings: [],
          sectors: [],
          events: { earningsFrom: null, earningsTo: null, exDividendDate: null, dividendDate: null },
          earnings: [],
          analysts: null,
        },
        stale: false,
        online: true,
      },
    }),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await page.locator('.holding-name', { hasText: 'VOO' }).first().click();
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  const range = facts.getByRole('img', {
    name: /^Lowest .+ and highest .+ in the past year; now .+, 60% of the way up$/,
  });
  await expect(range).toBeVisible();
  await expect(facts.getByText('52-week low', { exact: true })).toHaveCount(0);
  const mark = (await range.locator('.range-mark.now').boundingBox())!;
  const track = (await range.locator('.year-range-track').boundingBox())!;
  expect(Math.abs(mark.x + mark.width / 2 - (track.x + track.width * 0.6))).toBeLessThan(3);
});

for (const found of [true, false]) {
  test(`a holding's key facts are asked for ${found ? 'the listing its prices come from' : 'its own ticker without prices'}`, async ({
    page,
  }) => {
    const points = Array.from({ length: 30 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10),
      close: 100 + i,
    }));
    // The bare ticker priced on another exchange, the way a fund bought in Europe is found under its suffix.
    await page.route('**/api/markets/chart', route =>
      found
        ? route.fulfill({
            json: {
              symbol: 'VOO.AS',
              name: 'VOO',
              exchange: null,
              kind: 'ETF',
              currency: 'EUR',
              price: 129,
              start: 100,
              yearHigh: null,
              yearLow: null,
              at: points.at(-1)!.date,
              points,
            },
          })
        : route.fulfill({ status: 404, json: { error: 'No prices for this asset.' } }),
    );
    const asked: string[] = [];
    await page.route('**/api/markets/facts', route => {
      const body = route.request().postDataJSON() ?? {};
      asked.push(body.symbol ?? new URL(route.request().url()).searchParams.get('symbol'));
      return route.fulfill({ json: { data: null, stale: false, online: true } });
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/#/investments');
    await page.locator('.holding-name', { hasText: 'VOO' }).first().click();
    await expect(page.getByRole('region', { name: 'Key facts', exact: true })).toContainText(
      'No public facts available',
    );
    expect(asked).toEqual([found ? 'VOO.AS' : 'VOO']);
  });
}

test('on a holding page the key facts are part of the About card, not a card inside it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/investments');
  await page.locator('.holding-name', { hasText: 'AAPL' }).first().click();
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  await expect(facts).toContainText('Market cap');
  const inner = await facts.locator('> .card').evaluate(e => {
    const style = getComputedStyle(e);
    return { edge: style.borderTopWidth, surface: style.backgroundColor };
  });
  expect(inner).toEqual({ edge: '0px', surface: 'rgba(0, 0, 0, 0)' });
  await page.goto('/#/markets/SMPL');
  const own = page.getByRole('region', { name: 'Key facts', exact: true }).locator('> .card');
  expect(await own.evaluate(e => getComputedStyle(e).borderTopWidth)).not.toBe('0px');
});

test('a quote that arrives late never replaces a price typed, nor stands as the price of an earlier trade', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.goto('/#/markets/EXON.DE');
  const open = page.getByRole('button', { name: 'Add to my holdings' });
  await expect(open).toBeVisible();
  // Only the dialog's own quote is held back, once the page has its chart.
  await page.route('**/api/markets/chart', async route => {
    await held;
    await route.fallback();
  });
  await open.click();
  const add = page.getByRole('dialog', { name: 'Add a holding' });
  const price = add.getByRole('textbox', { name: 'Price per unit' });
  // WebKit can lose a fill made as the dialog opens: the quote is let go only once the price is there.
  await expect(async () => {
    await price.fill('99');
    await expect(price).toHaveValue('99', { timeout: 500 });
  }).toPass();
  release();
  await expect(add.getByText(/^Latest price/)).toBeVisible();
  await expect(price).toHaveValue('99');
  await page.unroute('**/api/markets/chart');
  // Untouched, the quote fills a trade dated today, and leaves an earlier one for the person to enter.
  await page.reload();
  await page.getByRole('button', { name: 'Add to my holdings' }).click();
  await expect(price).toHaveValue('130');
  await add.getByRole('textbox', { name: 'Date', exact: true }).fill('2026-01-15');
  await expect(price).toHaveValue('');
});

test('a figure or two beyond the tiles is listed, never hidden behind "1 more figure"', async ({ page }) => {
  // The listing's own facts with only its headline figures known and one more.
  await page.route('**/api/markets/facts**', async route => {
    const answer = await (await route.fetch()).json();
    const metrics = answer.data?.metrics ?? {};
    // A share's headline figures, and one more besides.
    const tiles = ['marketCap', 'trailingPE', 'forwardPE', 'dividendYield', 'profitMargin', 'revenueGrowth'];
    const extra = Object.keys(metrics).find(
      key => metrics[key] !== null && !tiles.includes(key) && key !== 'yearLow' && key !== 'yearHigh',
    );
    const kept = [...tiles, extra];
    for (const key of Object.keys(metrics)) if (!kept.includes(key)) metrics[key] = null;
    await route.fulfill({ json: answer });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/SMPL');
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  await expect(facts.locator('.market-fact-tiles .stat').first()).toBeVisible();
  // Whatever is left over (one or two) is on the page as it is, with no disclosure to open.
  await expect(facts.locator('.more-facts')).toHaveCount(0);
  await expect(facts.locator('.market-fact-list dt').first()).toBeVisible();
});

test('the figures beyond the tiles are read in groups, each only when it holds one', async ({ page }) => {
  // A share with every figure known: six are tiles, the rest wait under Other figures.
  await page.route('**/api/markets/facts**', async route => {
    const answer = await (await route.fetch()).json();
    for (const key of Object.keys(answer.data?.metrics ?? {})) answer.data.metrics[key] ??= 1.5;
    await route.fulfill({ json: answer });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets/SMPL');
  const facts = page.getByRole('region', { name: 'Key facts', exact: true });
  await facts.locator('.more-facts > summary').click();
  for (const group of ['Valuation', 'Income', 'Fund details', 'Trading']) {
    await expect(facts.getByRole('heading', { name: group, exact: true })).toBeVisible();
  }
  // A share's margin and growth are among its tiles, so there is no Business group left to show.
  await expect(facts.getByRole('heading', { name: 'Business', exact: true })).toHaveCount(0);
  const valuation = facts.getByRole('region', { name: 'Valuation', exact: true });
  await expect(valuation.getByText('P/E, trailing', { exact: true })).toHaveCount(0);
  await expect.poll(() => fitsWidth(page)).toBe(true);
});

for (const chartCurrency of ['GBp', 'EUR']) {
  test(`today’s price in ${chartCurrency} isn’t marked on facts in GBP, and says why`, async ({ page }) => {
    const points = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10),
      close: 500 + i,
    }));
    await page.route('**/api/markets/chart', route =>
      route.fulfill({
        json: {
          symbol: 'VOO',
          name: 'VOO',
          exchange: null,
          kind: 'ETF',
          currency: chartCurrency,
          price: 540,
          start: 500,
          yearHigh: null,
          yearLow: null,
          at: points.at(-1)!.date,
          points,
        },
      }),
    );
    await page.route('**/api/markets/facts', route =>
      route.fulfill({
        json: {
          data: {
            symbol: 'VOO',
            source: 'Synthetic',
            kind: 'ETF',
            currency: 'GBP',
            epsCurrency: null,
            asOf: '2026-10-20',
            metrics: { yearLow: 4.8, yearHigh: 5.8, expenseRatio: 0.0003 },
            sector: null,
            industry: null,
            country: null,
            employees: null,
            summary: null,
            website: null,
            category: null,
            inceptionDate: null,
            holdings: [],
            sectors: [],
            events: { earningsFrom: null, earningsTo: null, exDividendDate: null, dividendDate: null },
            earnings: [],
            analysts: null,
          },
          stale: false,
          online: true,
        },
      }),
    );
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/#/investments');
    await page.locator('.holding-name', { hasText: 'VOO' }).first().click();
    const facts = page.getByRole('region', { name: 'Key facts', exact: true });
    await expect(facts).toContainText(`Today’s price is in ${chartCurrency} and these figures in GBP`);
    await expect(facts.locator('.range-mark.now')).toHaveCount(0);
  });
}
