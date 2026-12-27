// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding's own page: reached from its preview, with price, position, performance and sections; back returns.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page, test } from './clock';
import { amounts, chartTools, choose, openHolding } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

/** Sixty daily bars for Apple that climb one dollar a day, from 21 August. */
async function climbingApple(page: Page) {
  await page.route('**/api/markets/chart', async route => {
    const query = route.request().postDataJSON();
    const real = await (await route.fetch({ postData: JSON.stringify({ ...query, symbol: 'EXON.DE' }) })).json();
    const points = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 7, 21 + i)).toISOString().slice(0, 10),
      open: 99 + i,
      high: 130 + i,
      low: 70 + i,
      close: 100 + i,
      volume: 10,
    }));
    await route.fulfill({ json: { ...real, symbol: 'AAPL', currency: 'USD', points } });
  });
}

for (const width of [1280, 390]) {
  test(`a holding opens on its own page at ${width}px, with its position and sections`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openHolding(page, 'AAPL');
    await expect(page).toHaveURL(/#\/investments\/holding\?key=/);
    await expect(page.getByRole('heading', { level: 1, name: /Apple/ })).toBeVisible();
    const position = page.getByRole('complementary', { name: 'Your position', exact: true });
    await expect(position).toContainText('Invested');
    await expect(position).toContainText('Share of portfolio');
    await expect(position).toContainText('Open gain');
    // Your value is the sources' valuation, dated: apart from the market price on the chart.
    await expect(position.locator('.holding-panel-top')).toContainText(
      /Your value, \w{3} \d{1,2}|Your value, \d{1,2} \w{3}/,
    );
    await choose(page, 'Holding sections', /^Held in \d+ source/);
    await expect(page.locator('.holding-source-row').first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: /Apple/ })).toBeVisible();
    expect(await fitsWidth(page)).toBeTruthy();
    // One way back: the page's own on a wide screen, the top bar's on a phone.
    await expect(page.getByRole('button', { name: /^back to investments$/i })).toHaveCount(1);
    await page.getByRole('button', { name: /^back to investments$/i }).click();
    await expect(page).toHaveURL(/#\/investments$/);
  });
}

test('Back from a holding returns to the place in the list it was opened from, without a loop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/#/overview');
  await page.goto('/#/investments');
  const apple = page.getByRole('button', { name: /^AAPL,? Apple\b/ }).first();
  await apple.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(100);
  await apple.click();
  await expect(page).toHaveURL(/#\/investments\/holding\?key=/);
  await page.getByRole('button', { name: /^back to investments$/i }).click();
  await expect(page).toHaveURL(/#\/investments$/);
  // The same place in the list, give or take a row's rounding.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 40);
  // Browser Back now goes on to where the list was reached from, not into the holding again.
  await page.goBack();
  await expect(page).not.toHaveURL(/holding/);
  // Opened directly, from a link: Back goes to its list.
  await page.goto('/#/investments/holding?key=missing');
  await page.reload();
  await page.getByRole('button', { name: 'Back to investments', exact: true }).click();
  await expect(page).toHaveURL(/#\/investments$/);
});

test('an address for a holding no longer held says so and offers the way back', async ({ page }) => {
  await page.goto('/#/investments/holding?key=missing');
  await expect(page.getByText('This holding isn’t in your portfolio any more')).toBeVisible();
  await page.getByRole('button', { name: 'Back to investments', exact: true }).click();
  await expect(page).toHaveURL(/#\/investments$/);
});

test('a holding’s Activity shows what its price did after each of your sales of it, whatever the period', async ({
  page,
}) => {
  const asked: Record<string, unknown>[] = [];
  // The server's figures are covered by tests/shared/investments/aftersale.test.mjs; this checks the request and how they're shown.
  await page.route('**/api/journal/after', route => {
    const query = route.request().postDataJSON() ?? {};
    asked.push(query);
    return route.fulfill({
      json: {
        waiting: 0,
        omitted: 0,
        summary: [{ days: 30, known: 2, higher: 1, average: 2.5 }],
        rows: ['2026-06-20', '2026-08-02'].map((soldOn, i) => ({
          name: 'Apple',
          symbol: 'AAPL',
          soldOn,
          status: 'ready',
          after: { 30: i ? -4 : 9 },
          latest: null,
        })),
      },
    });
  });
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Activity');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'After you sold' }) });
  await expect(card).toContainText('What the price did after each of your 2 sales');
  await expect(card.getByRole('columnheader', { name: 'Sold', exact: true })).toHaveCount(0);
  await expect(card.getByRole('row', { name: /Jun 20/ })).toContainText('+9%');
  await expect(card.getByRole('row', { name: /Aug 2\b/ })).toContainText('-4%');
  const query = asked.at(-1)!;
  expect(query.symbols).toEqual(['AAPL']);
  expect(query.from).toBeUndefined();
});

for (const width of [1280, 390]) {
  test(`a holding’s share is the same in the list and on its page, and unknown while a rate is missing, at ${width}px`, async ({
    page,
  }) => {
    const sample = demoWorkspace();
    // Another account, in a currency whose rate can go missing.
    const extra = {
      ...sample.accounts.find((a: { kind: string }) => a.kind === 'Cash')!,
      id: 'share-extra',
      name: 'Extra portfolio',
      kind: 'Investments',
      currency: 'GBP',
      amount: '4000.00',
      fx: '1.15',
    };
    let rateless = false;
    await page.route('**/api/fx', async route => {
      const answer = await (await route.fetch()).json();
      if (rateless) delete answer.rates.GBP;
      await route.fulfill({ json: answer });
    });
    await page.setViewportSize({ width, height: 900 });
    const share = page
      .getByRole('complementary', { name: 'Your position', exact: true })
      .locator('.stat')
      .filter({ hasText: /Share of/ })
      .locator('strong')
      .first();
    const compare = async (text: RegExp) => {
      await page.goto('/#/investments');
      await page.reload();
      const row = page.locator('.holdings-table tbody tr').filter({ hasText: 'VOO' });
      const listed = row.locator('.share small');
      await expect(listed).toHaveText(text);
      const words = (await listed.textContent())!;
      // Its bar is drawn against the same whole, and not at all when that is unknown.
      const bar = row.locator('.share .bar i');
      if (words === '—') {
        await expect(bar).toHaveCount(0);
      } else if (width > 1000) {
        // In proportion in every row, the smallest too: no least width makes 4% look like 10%.
        const drawn = await page.locator('.holdings-table .share').evaluateAll(cells =>
          // A row whose value isn't known (an account with no rate) has no bar to measure.
          cells
            .filter(cell => cell.querySelector('.bar'))
            .map(cell => {
              const track = cell.querySelector('.bar')!.getBoundingClientRect().width;
              const fill = cell.querySelector('.bar i')!.getBoundingClientRect().width;
              return Math.abs((fill / track) * 100 - parseFloat(cell.textContent!));
            }),
        );
        expect(drawn.length).toBeGreaterThan(5);
        expect(Math.max(...drawn)).toBeLessThan(0.6);
      }
      await row.getByRole('button', { name: /VOO/ }).first().click();
      await expect(share).toHaveText(words);
    };
    await loadWorkspace(page, sample);
    await compare(/^26\.3%$/);
    await loadWorkspace(page, { ...sample, accounts: [...sample.accounts, extra] });
    // The other account's value counts too, whatever it's in.
    await compare(/^2[0-5]\.\d%$/);
    // With no rate for it what the whole comes to isn't known, and neither is a share of it.
    rateless = true;
    await compare(/^—$/);
    // An account known to be empty needs no rate: nothing is nothing in any currency.
    for (const empty of ['0', '0.00']) {
      const accounts = [...sample.accounts, { ...extra, amount: empty }];
      await loadWorkspace(page, { ...sample, accounts });
      await compare(/^26\.3%$/);
    }
  });

  test(`a share that can’t be part of a whole is only a number, at ${width}px`, async ({ page }) => {
    const sample = demoWorkspace();
    // Borrowing leaves the accounts worth less than what they hold.
    const worth = (amount: string) =>
      sample.accounts.map(a => (a.kind === 'Investments' || a.kind === 'Crypto' ? { ...a, amount } : a));
    await page.setViewportSize({ width, height: 900 });
    const row = page.locator('.holdings-table tbody tr').filter({ hasText: 'VOO' });
    const position = page.getByRole('complementary', { name: 'Your position', exact: true });
    const stat = position.locator('.stat').filter({ hasText: /Share of/ });
    const open = async (amount: string) => {
      await loadWorkspace(page, { ...sample, accounts: worth(amount) });
      await page.goto('/#/investments');
      await page.reload();
      await expect(row.locator('.share small')).toHaveText(/%$|^—$/);
    };
    const share = async () => parseFloat((await row.locator('.share small').textContent())!);
    const toPage = () => row.getByRole('button', { name: /VOO/ }).first().click();

    await open('3000.00');
    // The figure waits for its reading, as a dash.
    await expect.poll(share).toBeGreaterThan(100);
    await expect(row.locator('.share .bar')).toHaveCount(0);
    await toPage();
    await expect(stat.locator('strong').first()).toHaveText(/^\d{3}/);
    await expect(stat.locator('.mini-ring')).toHaveCount(0);

    // All of it is still a whole.
    await open('20000.00');
    await expect.poll(share).toBeLessThan(100);
    await expect(row.locator('.share .bar')).toHaveCount(1);
    await toPage();
    await expect(stat.locator('.mini-ring')).toHaveCount(1);
  });
}

type Account = { kind: string; amount: string };

for (const { change, edit, after } of [
  {
    change: 'the accounts are worth twice as much',
    edit: (a: Account) => ({ ...a, amount: String(Number(a.amount) * 2) }),
    // The account doubled and the holding in it did not, so its share of all investments is another one.
    after: /^(?!26\.3%)\d+\.\d%$/,
  },
  // The holding and the total halve together, so the share stays.
  { change: 'only half of them is yours', edit: (a: Account) => ({ ...a, share: 50 }), after: '26.3%' },
]) {
  test(`a holding’s share is of one reading when ${change}: it waits for its figures, and a failed read keeps the last`, async ({
    page,
  }) => {
    const sample = demoWorkspace();
    let how: 'answer' | 'fail' | Promise<void> = 'answer';
    await page.route('**/api/insights', async route => {
      if (how instanceof Promise) await how;
      if (how === 'fail') return route.fulfill({ status: 502, json: { error: 'Synthetic failure.' } });
      await route.continue().catch(() => {});
    });
    const answered = (path: string) => page.waitForResponse(response => response.url().endsWith(path));
    const readAgain = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.setViewportSize({ width: 1280, height: 900 });
    await openHolding(page, 'VOO');
    const share = page
      .getByRole('complementary', { name: 'Your position', exact: true })
      .locator('.stat')
      .filter({ hasText: /Share of/ })
      .locator('strong')
      .first();
    await expect(share).toHaveText('26.3%');
    // What the accounts are worth follows at once; what they hold is read a moment later.
    const accounts = sample.accounts.map((a: Account) =>
      a.kind === 'Investments' || a.kind === 'Crypto' ? edit(a) : a,
    );
    await loadWorkspace(page, { ...sample, accounts });
    let open = () => {};
    how = new Promise<void>(resolve => (open = resolve));
    const workspace = answered('/api/workspace');
    await readAgain();
    await workspace;
    await page.waitForTimeout(400);
    await expect(share).toHaveText('26.3%');
    // That read fails: still the last share the two gave together.
    const failed = answered('/api/insights');
    how = 'fail';
    open();
    expect((await failed).status()).toBe(502);
    await page.waitForTimeout(400);
    await expect(share).toHaveText('26.3%');
    // Read again, both together: the share of what they are now.
    const read = answered('/api/insights');
    how = 'answer';
    await readAgain();
    await read;
    await expect(share).toHaveText(after);
  });
}

test('a trade’s arrow points at the line in an area chart, and at the bar’s low or high with candles', async ({
  page,
}) => {
  await climbingApple(page);
  await page.route('**/api/history', route => {
    const query = route.request().postDataJSON() ?? {};
    if (query.kind !== 'activity') return route.continue();
    const row = { symbol: 'AAPL', quantity: '1', amount: '100', currency: 'USD' };
    const rows = [
      { ...row, id: 'buy', kind: 'TradeOpen', date: '2026-08-31' },
      { ...row, id: 'sell', kind: 'TradeClose', date: '2026-09-10T10:00:00.000Z' },
    ];
    return route.fulfill({ json: { rows, total: 2, pages: 1, page: 0 } });
  });
  await openHolding(page, 'AAPL');
  const chart = page.locator('[data-trades="2"]');
  await expect(chart).toHaveAttribute('data-traded', 'close close');
  // Tapping a badge opens the list of trades at its own, so a tap and the keyboard reach the same words.
  await chart.hover({ position: { x: 5, y: 5 } });
  const [x, y] = (await chart.getAttribute('data-badges'))!.split(' ')[0]!.split(',').map(Number);
  await chart.click({ position: { x: x!, y: y! } });
  const list = page.locator('.pro-trades').first();
  await expect(list).toHaveJSProperty('open', true);
  await expect(list.locator('li.picked')).toHaveText(/2026.*Bought 1.*\$100\.00/);
  await expect(list.locator('li.picked')).toBeFocused();
  // Closed, then the same badge again: it opens once more at the same trade.
  await list.locator(':scope > summary').click();
  await expect(list).toHaveJSProperty('open', false);
  await chart.click({ position: { x: x!, y: y! } });
  await expect(list).toHaveJSProperty('open', true);
  await expect(list.locator('li.picked')).toBeFocused();
  expect(await chart.evaluate(el => Object.values(el.dataset).join(' '))).not.toMatch(/\b(110|120)\b/);
  // In the row on a wide screen, in Chart tools on a phone.
  const tools = page.locator('.price-chart').first();
  await chartTools(tools);
  await choose(page, 'Chart type', 'Candles');
  await expect(chart).toHaveAttribute('data-traded', 'low high');
  await page.evaluate(() => localStorage.clear());
});

test('on a phone with motion on, a holding opens with a step forward and Back steps back; main pages have none', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'The step is a phone movement');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/#/overview');
  await page.goto('/#/investments');
  // Every step the page is marked with, as it happens.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { steps: string[] }).steps = seen;
    new MutationObserver(() => {
      const step = document.documentElement.dataset.step;
      if (step) seen.push(step);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-step'] });
  });
  const steps = () => page.evaluate(() => (window as unknown as { steps: string[] }).steps.join(','));
  await page
    .getByRole('button', { name: /^AAPL,? Apple\b/ })
    .first()
    .click();
  await expect(page).toHaveURL(/holding/);
  await expect.poll(steps).toBe('forward');
  await page.getByRole('button', { name: /^back to investments$/i }).click();
  await expect(page).toHaveURL(/#\/investments$/);
  await expect.poll(steps).toBe('forward,back');
  // Peers: a main page to another has no direction.
  await page.goto('/#/overview');
  await expect.poll(steps).toBe('forward,back');
});

test('back from a holding, the list keeps its search and the row it was opened from has the focus', async ({
  page,
}) => {
  await page.goto('/#/overview');
  await page.goto('/#/investments');
  const search = page.getByRole('textbox', { name: 'Search holdings', exact: true });
  await search.fill('Apple');
  const apple = page.getByRole('button', { name: /^AAPL,? Apple\b/ }).first();
  await apple.click();
  await expect(page).toHaveURL(/holding/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/investments$/);
  await expect(search).toHaveValue('Apple');
  await expect(page.getByRole('button', { name: /^AAPL,? Apple\b/ }).first()).toBeFocused();
  await search.fill('');
});

test('on a wide screen every figure in a holding’s tiles shows whole, none cut short', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHolding(page, 'AAPL');
  const figures = page.locator('.holding-stats .stat > strong');
  await expect(figures.first()).toBeVisible();
  const cut = await figures.evaluateAll(els =>
    els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent),
  );
  expect(cut).toEqual([]);
});

for (const width of [390, 1280]) {
  test(`crowded trades share one badge per bar, Day to Week to Month, none lost or doubled, at ${width} px`, async ({
    page,
  }) => {
    await climbingApple(page);
    // Two buys on one day, a buy and a sell on another, a sell two days later, and a buy the next month.
    await page.route('**/api/history', route => {
      const query = route.request().postDataJSON() ?? {};
      if (query.kind !== 'activity') return route.continue();
      const row = { symbol: 'AAPL', quantity: '1', amount: '100', currency: 'USD' };
      const rows = [
        { ...row, id: 'b1', kind: 'TradeOpen', date: '2026-09-01' },
        { ...row, id: 'b2', kind: 'TradeOpen', date: '2026-09-01T15:00:00.000Z' },
        { ...row, id: 'b3', kind: 'TradeOpen', date: '2026-09-10' },
        { ...row, id: 's1', kind: 'TradeClose', date: '2026-09-10T16:00:00.000Z' },
        { ...row, id: 's2', kind: 'TradeClose', date: '2026-09-12' },
        { ...row, id: 'b4', kind: 'TradeOpen', date: '2026-10-05' },
      ];
      return route.fulfill({ json: { rows, total: rows.length, pages: 1, page: 0 } });
    });
    await page.setViewportSize({ width, height: 900 });
    await openHolding(page, 'AAPL');
    const chart = page.locator('[data-trades="6"]');
    const list = page.locator('.pro-trades').first();
    // Each trade listed once, whatever the bars are.
    const listed = async () => {
      return {
        days: await list.locator(':scope > ul > li').count(),
        trades: await list.locator('.pro-trade-entry').count(),
      };
    };
    await expect(chart).toHaveAttribute('data-traded', 'close close close close');
    expect(await listed()).toEqual({ days: 4, trades: 6 });
    await list.locator(':scope > summary').click();
    const group = list.locator(':scope > ul > li > details').first();
    await expect(group.locator('summary')).toContainText('2026');
    await expect(group.locator('summary')).toContainText('2 buys');
    await expect(group.locator('.pro-trade-entry').first()).not.toBeVisible();
    await group.locator('summary').click();
    await expect(group.locator('.pro-trade-entry').first()).toBeVisible();
    const tools = page.locator('.price-chart').first();
    for (const [every, badges] of [
      ['Week', 3],
      ['Month', 2],
      ['Day', 4],
    ] as const) {
      await chartTools(tools);
      await choose(page, 'Each bar is', every);
      await expect(chart).toHaveAttribute('data-ready', 'true');
      await expect.poll(async () => (await chart.getAttribute('data-traded'))?.split(' ').length).toBe(badges);
      // The list goes by the day of each trade, so it stays the same however much one bar spans.
      expect(await listed()).toEqual({ days: 4, trades: 6 });
      if (width < 600) await page.keyboard.press('Escape');
    }
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('hidden amounts hide a holding’s share of the whole, in the list, on its page and in the day’s mix', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  const row = page.locator('.holdings-table tbody tr').filter({ hasText: 'VOO' });
  await expect(row.locator('.share small')).toHaveText(/\d%$/);
  const eye = page.getByRole('button', { name: 'Hide amounts', exact: true }).first();
  await eye.click();
  await expect(row.locator('.share small')).toHaveText('••••');
  await expect(row.locator('.share .bar')).toHaveCount(0);
  await row.getByRole('button', { name: /VOO/ }).first().click();
  const share = page
    .getByRole('complementary', { name: 'Your position', exact: true })
    .locator('.stat')
    .filter({ hasText: /Share of/ });
  await expect(share).toContainText('••••');
  await expect(share).not.toContainText(/\d/);
  await expect(share.locator('.mini-ring')).toHaveCount(0);
  // Markets: the combined move of what you hold gives the mix away; the map's tiles are all one size.
  await page.goto('/#/markets');
  const summary = page.locator('.held-summary');
  await expect(summary).toBeVisible();
  // How many holdings it counts is no amount; every figure is masked.
  expect((await summary.innerText()).replace(/from \d+ holdings?/, '')).not.toMatch(/\d/);
});

test('a holding’s average cost is also in its price’s currency, and a value far from units × price says so', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // A price far below what the source values the position at: likely another listing or unit.
  await page.route('**/api/markets/chart', async route => {
    const query = route.request().postDataJSON();
    const real = await (await route.fetch({ postData: JSON.stringify({ ...query, symbol: 'EXON.DE' }) })).json();
    const points = Array.from({ length: 30 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 8, 21 + i)).toISOString().slice(0, 10),
      open: 20,
      high: 20,
      low: 20,
      close: 20,
      volume: 10,
    }));
    await route.fulfill({ json: { ...real, symbol: 'AAPL', currency: 'USD', price: 20, points } });
  });
  await openHolding(page, 'AAPL');
  const position = page.getByRole('complementary', { name: 'Your position', exact: true });
  await expect(position.locator('.holding-panel-top')).toContainText('Far from units × today’s price');
  await expect(position.locator('.stat').filter({ hasText: 'Average cost' })).toContainText(
    /€[\d,.]+\s*(US)?\$[\d,.]+/,
  );
  expect(await fitsWidth(page)).toBeTruthy();
});

test('a holding’s price chart marks your buys on the line and names them in the reading', async ({ page }) => {
  const points: { date: string; close: number; open: number; high: number; low: number }[] = [];
  for (
    let day = new Date('2025-10-20T00:00:00Z'), i = 0;
    day <= new Date('2026-10-20T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + 1), i++
  ) {
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const close = 480 + i * 0.25;
    points.push({ date: day.toISOString().slice(0, 10), close, open: close - 1, high: close + 2, low: close - 2 });
  }
  const last = points.at(-1)!;
  await page.route('**/api/markets/chart', route =>
    route.fulfill({
      json: {
        symbol: 'VOO',
        name: 'VOO',
        exchange: null,
        kind: 'ETF',
        currency: 'USD',
        price: last.close,
        start: points[0]!.close,
        yearHigh: null,
        yearLow: null,
        at: last.date,
        points,
      },
    }),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await page.locator('.holding-name', { hasText: 'VOO' }).first().click();
  const chart = page.locator('.holding-chart');
  // The sample bought VOO when it opened the position and on the 1st of each of the plan's six months: a mark on the
  // chart for each, named in words for a screen reader.
  const marks = chart.locator('.pro-trade-entry');
  await expect(marks).toHaveCount(7);
  await expect(marks.first()).toHaveText(/\d{4}.*Bought.*\$[\d,.]+/);
  await expect(chart.locator('.price-chart-plot canvas').first()).toBeVisible();
  await expect(chart.locator('.price-chart-plot')).toHaveAttribute('data-trades', '7');
});

test('a trade with no cash on its line is named by what was bought, and trades on later pages are drawn too', async ({
  page,
}) => {
  const points: { date: string; close: number }[] = [];
  for (
    let day = new Date('2025-10-20T00:00:00Z'), i = 0;
    day <= new Date('2026-10-20T00:00:00Z');
    day.setUTCDate(day.getUTCDate() + 1), i++
  ) {
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    points.push({ date: day.toISOString().slice(0, 10), close: 480 + i * 0.25 });
  }
  const last = points.at(-1)!;
  await page.route('**/api/markets/chart', route =>
    route.fulfill({
      json: {
        symbol: 'VOO',
        name: 'VOO',
        exchange: null,
        kind: 'ETF',
        currency: 'USD',
        price: last.close,
        start: points[0]!.close,
        yearHigh: null,
        yearLow: null,
        at: last.date,
        points,
      },
    }),
  );
  // A source that keeps the cash elsewhere: each trade's amount is zero. 202 rows, so the newest are on page two.
  const rows = [
    ...Array.from({ length: 199 }, (_, i) => ({
      date: '2026-01-05',
      kind: 'TradeOpen',
      amount: '0.00',
      currency: 'USD',
      symbol: i % 2 ? 'VOOG' : 'VOO',
      quantity: '1',
    })),
    {
      date: '2026-03-02',
      kind: 'TradeOpen',
      amount: '0.00',
      currency: 'USD',
      symbol: 'VOO',
      quantity: '0.5',
      price: '500.00',
    },
    { date: '2026-09-01', kind: 'TradeClose', amount: '0.00', currency: 'USD', symbol: 'VOO' },
    // From a euro wallet: the price is the listing's dollars, so it isn't shown as euros.
    {
      date: '2026-06-01',
      kind: 'TradeOpen',
      amount: '-412.00',
      currency: 'EUR',
      symbol: 'VOO',
      quantity: '1',
      price: '450.00',
    },
  ];
  await page.route('**/api/history', async route => {
    const asked = route.request().postDataJSON() as { kinds?: string[]; page?: number };
    if (!asked.kinds?.includes('TradeOpen')) return route.continue();
    const at = asked.page ?? 0;
    await route.fulfill({
      json: { total: rows.length, page: at, pages: 2, rows: rows.slice(at * 200, at * 200 + 200) },
    });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await page.locator('.holding-name', { hasText: 'VOO' }).first().click();
  const chart = page.locator('.holding-chart');
  const marks = chart.locator('.pro-trade-entry');
  const named = async (pattern: RegExp) => expect(marks.filter({ hasText: pattern })).not.toHaveCount(0);
  await named(/\d{4}Sold/);
  // No cash on the line: the quantity alone, never "for $0.00", and never the price (not the row's to say).
  await named(/Bought 0\.5—$/);
  await expect(marks.filter({ hasText: '500' })).toHaveCount(0);
  await named(/Bought 1—$/);
  await named(/Bought 1€412\.00$/);
  await expect(marks.filter({ hasText: '450' })).toHaveCount(0);
  await expect(chart).not.toContainText('$0.00');
  await amounts(page, 'Hide');
  await named(/Bought ••••—$/);
  await expect(marks.filter({ hasText: '0.5' })).toHaveCount(0);
});

test('a holding page names its chosen section once: the chooser does, the card under it does not again', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHolding(page, 'AAPL');
  await expect(page.getByRole('heading', { level: 1, name: /Apple/ })).toBeVisible();
  const section = page.locator('.holding-section');
  // About is open first: its card keeps the name for a screen reader, but nothing visible repeats the chooser.
  const title = section.locator('.card-head h2').first();
  await expect(title).toHaveText('About');
  expect((await title.boundingBox())!.width).toBeLessThanOrEqual(1);
  await expect(page.getByRole('heading', { name: 'About', exact: true })).toHaveCount(1);
});
