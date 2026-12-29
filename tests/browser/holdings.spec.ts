// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding opens in place from either entry point, with its sources one action away.
import { expect, test } from './clock';
import { choose, chooseView, openHolding, overviewView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`holding identity, search and source detail work on a phone in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/investments');
    // By keyboard: Safari doesn't focus a button on click, so there would be nothing to return to.
    await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/investments\/holding/);
    await expect(page.getByRole('heading', { name: 'Apple', level: 1 })).toBeVisible();
    await choose(page, 'Holding sections', 'Held in 1 source');
    await expect(page.getByRole('button', { name: 'Open Long-term portfolio', exact: true })).toBeVisible();
    expect(await fitsWidth(page)).toBeTruthy();
    await page.goBack();
    await page.getByRole('textbox', { name: 'Search holdings', exact: true }).fill('no-such-holding');
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search holdings', exact: true }).fill('Crypto wallet');
    await expect(page.getByRole('button', { name: /^BTC,? Bitcoin\b/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^AAPL,? Apple\b/ })).toHaveCount(0);
    await page.goto('/#/overview');
    await overviewView(page, 'Everything');
    const widget = page.locator('[data-widget="holdings"]');
    await widget.getByRole('button', { name: /^AAPL,? Apple\b/ }).click();
    await choose(page, 'Holding sections', 'Held in 1 source');
    await page.getByRole('button', { name: 'Open Long-term portfolio', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Long-term portfolio', level: 1 })).toBeVisible();
  });
}

test('a holding opens its source on the positions, and that survives reload and history', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Held in 1 source');
  await page.getByRole('button', { name: 'Open Long-term portfolio', exact: true }).click();
  await expect(page).toHaveURL(/section=positions/);
  const sections = page.getByRole('combobox', { name: /section/i }).or(page.getByRole('group', { name: /section/i }));
  await expect(sections).toBeVisible();
  await expect(
    page
      .getByPlaceholder(/Search/)
      .or(page.getByText('Open positions'))
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/section=positions/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/investments\/holding/);
  await page.goForward();
  await expect(page).toHaveURL(/section=positions/);
});

test('columns can be switched off and stay off; the Closed switch lists each source’s closed positions', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'A folded table offers P/L and Return only: the next test');
  await page.goto('/#/investments');
  const table = page.locator('.holdings-table');
  await expect(table.getByRole('columnheader', { name: /Return/ })).toBeVisible();
  await page.getByRole('button', { name: /^(Columns|Row details)$/ }).click();
  await page.getByRole('checkbox', { name: 'Return', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await expect(table.getByRole('columnheader', { name: /Return/ })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.holdings-table').getByRole('columnheader', { name: /Return/ })).toHaveCount(0);
  await expect(page.locator('.holdings-table').getByRole('columnheader', { name: /Value/ })).toBeVisible();
  await page.getByRole('button', { name: /^(Columns|Row details)$/ }).click();
  await page.getByRole('checkbox', { name: 'Return', exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(page.locator('.holdings-table').getByRole('columnheader', { name: /Return/ })).toBeVisible();
  await choose(page, 'Positions', 'Closed');
  await expect(page.locator('.closed-positions').getByRole('heading', { name: 'Long-term portfolio' })).toBeVisible();
  await expect(page.locator('.closed-positions').getByRole('heading', { name: 'Crypto wallet' })).toHaveCount(0);
  await expect(page.locator('.closed-positions table tbody tr').first()).toBeVisible();
  // The subtitle counts what this list holds, and says how it is listed.
  await expect(page.getByText('1 closed position, listed per source', { exact: true })).toBeVisible();
  // The open list's rows: the same avatar size and the result's percentage in the same pill.
  const closedRow = page.locator('.closed-positions tbody tr').first();
  expect(
    await closedRow
      .locator('.avatar')
      .first()
      .evaluate(e => e.getBoundingClientRect().width),
  ).toBe(36);
  await expect(closedRow.locator('.closed-return .change-chip')).toBeVisible();
  await expect(closedRow).toContainText(/closed Oct \d+/);
  // One search for both lists: it narrows each source's closed positions, and says when none is left.
  await expect(page.getByRole('navigation', { name: 'Holdings pages', exact: true })).toHaveCount(0);
  const search = page.getByRole('textbox', { name: 'Search holdings', exact: true });
  await expect(search).toHaveCount(1);
  await search.fill('zzzz');
  await expect(closedRow).toHaveCount(0);
  await expect(page.locator('.closed-positions')).toContainText('No holdings match');
  await search.fill('TSLA');
  await expect(closedRow).toContainText('TSLA');
  await search.fill('');
  // Each source's table is a section of the Holdings card.
  const section = page.locator('.closed-positions > .card').first();
  expect(
    await section.evaluate(e => [getComputedStyle(e).borderLeftWidth, getComputedStyle(e).borderTopLeftRadius]),
  ).toEqual(['0px', '0px']);
  await choose(page, 'Positions', 'Open');
  await expect(page.locator('.holdings-table')).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`on a phone every column offered changes the rows, P/L and return apart, in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Folded, the choices are short lines under each value, and the menu is named for that.
    const menu = page.getByRole('button', { name: 'Row details', exact: true });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/investments');
    await page.reload();
    const gain = page.locator('.holdings-table tbody tr').filter({ hasText: 'AAPL' }).locator('.holding-gain');
    await expect(menu).toBeVisible();
    const toggle = async (name: string) => {
      await menu.click();
      await page.getByRole('checkbox', { name, exact: true }).click();
      await page.keyboard.press('Escape');
    };
    await expect(gain).toContainText(/Open gain \+€[\d,.]+/);
    await expect(gain).toContainText(/Return \+\d/);
    await page.getByRole('button', { name: /^(Columns|Row details)$/ }).click();
    await expect(page.getByRole('checkbox')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await toggle('Return');
    await expect(gain).toContainText('€');
    await expect(gain).not.toContainText('%');
    await toggle('Open gain');
    await expect(gain).toHaveCount(0);
    await toggle('Return');
    await expect(gain).toContainText('%');
    await expect(gain).not.toContainText('€');
    await toggle('Open gain');
    expect(await fitsWidth(page)).toBeTruthy();
    // Simple has no Columns menu, so what was hidden in Advanced is shown there.
    await toggle('Return');
    await toggle('Open gain');
    await expect(gain).toHaveCount(0);
    const detail = async (to: 'Simple' | 'Advanced') => {
      await page.evaluate(() => (location.hash = '#/settings/appearance'));
      await choose(page, 'Detail', to);
      await page.evaluate(() => (location.hash = '#/investments'));
    };
    await detail('Simple');
    await expect(gain).toContainText(/Open gain \+€[\d,.]+/);
    await expect(gain).toContainText(/Return \+\d/);
    await detail('Advanced');
    await expect(gain).toHaveCount(0);
    await toggle('Return');
    await toggle('Open gain');
    await expect(gain).toContainText(/Open gain/);
    // The closed positions have no such columns, so nothing is offered there.
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await choose(page, 'Positions', 'Closed');
    await expect(page.getByRole('button', { name: /^(Columns|Row details)$/ })).toHaveCount(0);
  });
}

test('a choice that goes from the open Columns menu hands the focus to one that stays', async ({ page, isMobile }) => {
  test.skip(isMobile, 'A phone’s width doesn’t change under an open menu');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /^(Columns|Row details)$/ }).click();
  const menu = page.locator('.category-pop');
  await menu.getByRole('checkbox', { name: 'Quantity', exact: true }).focus();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(menu.getByRole('checkbox', { name: 'Quantity', exact: true })).toHaveCount(0);
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await expect(menu.getByRole('checkbox').first()).toBeFocused();
  // The keyboard goes on from there.
  await page.keyboard.press('Space');
  await expect(menu.getByRole('checkbox').first()).not.toBeChecked();
  await page.keyboard.press('Space');
  await expect(menu.getByRole('checkbox').first()).toBeChecked();
});

test('the Columns menu follows the width while it is open', async ({ page, isMobile }) => {
  test.skip(isMobile, 'A phone’s width doesn’t change under an open menu');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /^(Columns|Row details)$/ }).click();
  const choices = page.locator('.category-pop').getByRole('checkbox');
  await expect(choices).toHaveCount(6);
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(choices).toHaveCount(2);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(choices).toHaveCount(3);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(choices).toHaveCount(6);
});

test('each logo is framed by what it is: badges fill the disc, one-colour marks go white on their colour, the rest keep theirs', async ({
  page,
}) => {
  // Logos are off on the test server: turn them on and give each symbol a drawn one.
  await page.route('**/api/settings', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), logos: true, logosForcedOff: false } });
  });
  const svg = (inner: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">${inner}</svg>`;
  const drawn: Record<string, string> = {
    // A coin: a filled circle on a clear background, a little short of its square and above the middle.
    BTC: svg(
      '<circle cx="100" cy="94" r="94" fill="#f7931a"/><rect x="85" y="44" width="30" height="100" fill="#ffffff"/>',
    ),
    // A black mark on its own white square.
    AAPL: svg('<rect width="200" height="200" fill="#ffffff"/><circle cx="100" cy="100" r="40" fill="#000000"/>'),
    // One colour on a clear background: a dark red wordmark, a green symbol, a black one, a yellow one.
    VOO: svg('<rect x="10" y="80" width="180" height="40" fill="#96151d"/>'),
    NVDA: svg('<rect x="40" y="60" width="120" height="80" fill="#76b900"/>'),
    ASML: svg('<rect x="20" y="80" width="160" height="40" fill="#111111"/>'),
    KO: svg('<rect x="20" y="80" width="160" height="40" fill="#fadc28"/>'),
    // A mark in several colours.
    MSFT: svg(
      '<rect x="30" y="30" width="60" height="60" fill="#f25022"/><rect x="110" y="110" width="60" height="60" fill="#00a4ef"/>',
    ),
    // A pale wordmark with a little colour under it.
    AMZN: svg(
      '<rect x="10" y="70" width="180" height="40" fill="#ffffff"/><rect x="40" y="130" width="120" height="10" fill="#ff9900"/>',
    ),
  };
  await page.route('**/api/logo?**', route => {
    const id = new URL(route.request().url()).searchParams.get('id') ?? '';
    return drawn[id]
      ? route.fulfill({ contentType: 'image/svg+xml', body: drawn[id] })
      : route.fulfill({ status: 404, body: '' });
  });
  await loadWorkspace(page);
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto('/#/investments');
  const disc = (symbol: string) =>
    page
      .locator('tbody tr')
      .filter({ has: page.getByText(symbol, { exact: true }) })
      .first()
      .locator('.avatar.logo');
  const padding = (symbol: string) =>
    disc(symbol)
      .locator('img')
      .evaluate(el => getComputedStyle(el).paddingLeft);
  const plate = (symbol: string) => disc(symbol).evaluate(el => getComputedStyle(el).backgroundColor);
  const ink = (symbol: string) => disc(symbol).locator('img');
  await expect(disc('BTC')).toHaveClass(/logo-fill/);
  expect(await padding('BTC')).toBe('0px');
  await expect(ink('BTC')).not.toHaveClass(/ink-/);
  // A round badge is its own disc: no plate behind it, centred and enlarged to fit.
  expect(await plate('BTC')).toBe('rgba(0, 0, 0, 0)');
  expect(await ink('BTC').evaluate(el => getComputedStyle(el).transform)).toMatch(/^matrix\(1\.0[3-9]/);
  // A black mark on a white square: pale on dark.
  await expect(disc('AAPL')).toHaveClass(/logo-fill/);
  await expect(ink('AAPL')).toHaveClass(/ink-invert/);
  // One colour on a clear background: white on a disc of that colour, with a margin.
  await expect(disc('VOO')).toHaveClass(/logo-mark/);
  await expect(ink('VOO')).toHaveClass(/ink-white/);
  expect(await plate('VOO')).toBe('rgb(150, 21, 29)');
  expect(await padding('VOO')).not.toBe('0px');
  await expect(ink('NVDA')).toHaveClass(/ink-white/);
  expect(await plate('NVDA')).toBe('rgb(118, 185, 0)');
  // Black: white on the dark plate. A light colour: a dark mark on it.
  await expect(disc('ASML')).toHaveClass(/plate-dark/);
  await expect(ink('ASML')).toHaveClass(/ink-white/);
  await expect(ink('KO')).toHaveClass(/ink-dark/);
  // Several colours: kept, on the pale plate. Drawn in white: kept, on the dark plate.
  await expect(ink('MSFT')).not.toHaveClass(/ink-/);
  expect(await plate('MSFT')).toBe('rgb(255, 255, 255)');
  await expect(disc('AMZN')).toHaveClass(/plate-dark/);
  await expect(ink('AMZN')).not.toHaveClass(/ink-/);
  // Turning a mark white leaves its disc's colour alone.
  for (const symbol of Object.keys(drawn)) {
    const box = await disc(symbol).boundingBox();
    expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([36, 36]);
    await expect(disc(symbol)).toHaveCSS('opacity', '1');
  }
});

test('the holdings list runs its full length, with its headings kept at the top of the window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto('/#/investments');
  const table = page.locator('.holdings-table');
  await expect(table.locator('tbody tr').first()).toBeVisible();
  // No inner scroll box: every row is laid out.
  const box = table.locator('xpath=ancestor::*[contains(@class,"holdings-scroll")][1]');
  expect(await box.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBeTruthy();
  await page.evaluate(() =>
    window.scrollTo(0, document.querySelector('.holdings-table')!.getBoundingClientRect().top + window.scrollY + 220),
  );
  await expect.poll(async () => Math.round((await table.locator('thead').boundingBox())!.y)).toBe(0);
  await expect(table.getByRole('columnheader', { name: /Value/ })).toBeVisible();
});

test('on a phone the Holdings view starts with its list; Essentials keeps the summary tiles', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'A phone layout');
  // The Holdings view is one of Advanced's.
  const advanced = { values: { 'olvos-detail': 'advanced' } };
  expect((await page.request.post('/api/preferences', { data: advanced })).ok()).toBeTruthy();
  await page.goto('/#/investments');
  const tiles = page.locator('.investment-summary');
  await expect(tiles).toBeVisible();
  await chooseView(page, 'Holdings');
  await expect(tiles).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true }).first()).toBeInViewport();
  await chooseView(page, 'Essentials');
  await expect(tiles).toBeVisible();
});

test('without exchange rates the portfolio is unavailable, not zero, and the list says why with a retry', async ({
  page,
}) => {
  let refuse = true;
  await page.route('**/api/fx', route => (refuse ? route.fulfill({ status: 503, body: '' }) : route.fallback()));
  await page.goto('/#/investments');
  const value = page.locator('.investment-summary').first();
  await expect(value).toContainText('Unavailable');
  await expect(value).toContainText(/accounts? waits? for an exchange rate/);
  await expect(page.getByText('No holdings match', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toHaveCount(0);
  await expect(page.getByText('Exchange rates haven’t loaded', { exact: true })).toBeVisible();
  refuse = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(value).not.toContainText('Unavailable');
  await expect(page.getByText('Exchange rates haven’t loaded', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Search holdings', exact: true })).toBeVisible();
});

test('a coin closed at a general broker asks for the coin’s logo, never a share with the same ticker', async ({
  page,
}) => {
  // Logos are off on the test server: turn them on, and note what is asked for.
  await page.route('**/api/settings', async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), logos: true, logosForcedOff: false } });
  });
  const asked: string[] = [];
  await page.route('**/api/logo?**', route => {
    const params = new URL(route.request().url()).searchParams;
    asked.push(`${params.get('type')}:${params.get('id')}`);
    return route.fulfill({ status: 404, body: '' });
  });
  // A coin the open list doesn't hold, so only the closed list asks for it. The broker's own statement marks it as one; the account itself is not a crypto account.
  await page.route('**/api/history', async route => {
    const query = route.request().postDataJSON();
    if (query?.kind !== 'trades') return route.continue();
    const trade = {
      externalId: 'synthetic-ada',
      name: 'ADA',
      symbol: 'ADA',
      assetClass: 'Crypto',
      openedAt: '2026-03-02',
      closedAt: '2026-06-01',
      quantity: 2,
      invested: '300.00',
      pnl: '40.00',
      currency: 'EUR',
      leverage: 1,
    };
    return route.fulfill({ json: { total: 1, page: 0, pages: 1, rows: [trade] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  // On a phone the table's filters fold behind one button in the Holdings toolbar.
  const toolbar = page.locator('.table-tools', { has: page.getByRole('heading', { name: 'Holdings', exact: true }) });
  await expect(toolbar.getByRole('textbox', { name: 'Search holdings', exact: true })).toBeVisible();
  const filters = toolbar.getByRole('button', { name: 'Filters', exact: true });
  if ((await filters.isVisible()) && (await filters.getAttribute('aria-expanded')) !== 'true') await filters.click();
  await toolbar.getByRole('button', { name: 'Closed', exact: true }).click();
  await expect(page.locator('.closed-positions').getByText('ADA', { exact: true }).first()).toBeVisible();
  // Which logo is asked for is what counts: a row drawn again may ask again (the server keeps logos), never another.
  await expect.poll(() => [...new Set(asked.filter(a => a.endsWith(':ADA')))]).toEqual(['crypto:ADA']);
});

test('on a phone a closed position keeps its name whole on a line, with the date below it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /reporting dates$/ }).click();
  await page.getByRole('button', { name: 'All time', exact: true }).click();
  await page.getByRole('button', { name: 'Apply period', exact: true }).click();
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await choose(page, 'Positions', 'Closed');
  await page.keyboard.press('Escape');
  const rows = page.locator('.closed-table tbody tr');
  await expect(rows.first()).toBeVisible();
  // A long date must not squeeze the name or split it over two lines.
  for (const row of await rows.all()) {
    const name = row.locator('.holding-line-name');
    const date = row.locator('.closed-on');
    const [n, d] = await Promise.all([name.boundingBox(), date.boundingBox()]);
    expect(n!.width).toBeGreaterThan(60);
    expect(n!.height).toBeLessThan(24);
    expect(d!.y).toBeGreaterThan(n!.y + n!.height - 2);
  }
});

test('holdings without a logo wear a colour of their own, and the class filter says how many each choice holds', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  const holdings = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Holdings', exact: true }) });
  await expect(holdings.locator('.avatar.monogram').first()).toBeVisible();
  const tints = await holdings
    .locator('.avatar.monogram')
    .evaluateAll(nodes =>
      nodes.map(node => [node.textContent, (node as HTMLElement).style.getPropertyValue('--tint')]),
    );
  expect(tints.length).toBeGreaterThan(5);
  expect(tints.every(([, tint]) => /^var\(--chart-[1-8]\)$/.test(tint ?? ''))).toBeTruthy();
  expect(new Set(tints.map(([, tint]) => tint)).size).toBeGreaterThan(2);
  await page.reload();
  await expect(holdings.locator('.avatar.monogram').first()).toBeVisible();
  expect(
    await holdings
      .locator('.avatar.monogram')
      .evaluateAll(nodes =>
        nodes.map(node => [node.textContent, (node as HTMLElement).style.getPropertyValue('--tint')]),
      ),
  ).toEqual(tints);

  const classes = holdings.getByRole('group', { name: 'Asset class', exact: true });
  const all = classes.getByRole('button', { name: 'Every class', exact: true });
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  const counts = await classes.locator('.seg-count').evaluateAll(nodes => nodes.map(node => Number(node.textContent)));
  expect(counts[0]).toBe(10);
  expect(counts.slice(1).reduce((sum, n) => sum + n, 0)).toBe(10);
  await classes.getByRole('button', { name: 'Crypto', exact: true }).click();
  await expect(holdings.locator('tbody tr')).toHaveCount(counts[counts.length - 1]);
});

test('closed holdings: a search that failed says so, and never that nothing matches', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Holdings');
  await choose(page, 'Positions', 'Closed');
  const closed = page.locator('.closed-positions');
  await expect(closed).toContainText('TSLA');
  // One closed position has no order to choose.
  await expect(closed.getByRole('combobox', { name: /^Sort/ })).toHaveCount(0);
  const search = page.getByRole('textbox', { name: 'Search holdings', exact: true });
  await search.fill('zzzz');
  await expect(closed).toContainText('No holdings match');
  // The next letter: a source that had nothing doesn't flash back in while it is asked.
  let most = 0;
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/history', async route => {
    await held;
    await route.continue();
  });
  await search.fill('zzzzz');
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(60);
    most = Math.max(most, await closed.locator('.card').count());
  }
  release();
  expect(most).toBe(0);
  await expect(closed).toContainText('No holdings match');
  await page.unroute('**/api/history');
  let failing = true;
  await page.route('**/api/history', async route => {
    if (failing && route.request().postDataJSON()?.kind === 'trades') {
      await route.fulfill({ status: 500, json: { error: 'Synthetic failure.' } });
    } else {
      await route.continue();
    }
  });
  await search.fill('TSLA');
  await expect(closed.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
  await expect(closed).not.toContainText('No holdings match');
  failing = false;
  for (const again of await closed.getByRole('button', { name: 'Try again' }).all()) await again.click();
  await expect(closed.locator('tbody tr')).toHaveCount(1);
  await expect(closed).toContainText('TSLA');
});

test('closed holdings on one page can still be put in order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route('**/api/history', async route => {
    const asked = route.request().postDataJSON();
    if (asked?.kind !== 'trades') return route.continue();
    const rows = ['AAA', 'BBB', 'CCC'].map((symbol, i) => ({
      externalId: symbol,
      symbol,
      name: `Synthetic ${symbol}`,
      assetClass: 'Stock',
      currency: 'EUR',
      invested: '100.00',
      pnl: `${i + 1}.00`,
      openedAt: '2026-10-01',
      closedAt: '2026-10-05',
    }));
    if (asked.sort === 'name-desc') rows.reverse();
    await route.fulfill({ json: { rows, total: 3, page: 0, pages: 1 } });
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Holdings');
  await choose(page, 'Positions', 'Closed');
  const first = page.locator('.closed-positions .card').first();
  await expect(first.locator('tbody tr').first()).toContainText('AAA');
  await first.getByRole('combobox', { name: /^Sort/ }).click();
  await page.getByRole('option', { name: 'Name Z–A' }).click();
  await expect(first.locator('tbody tr').first()).toContainText('CCC');
});

test('the holdings map names every tile it lets you press', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your holdings today' }) });
  await choose(card, 'Show holdings as', 'Map');
  const tiles = card.locator('button.held-tile');
  await expect(tiles.first()).toBeVisible();
  const blank = await tiles.evaluateAll(
    all =>
      all.filter(tile => {
        const box = tile.getBoundingClientRect();
        // A tile wide enough for a short symbol shows one.
        return box.width >= 48 && box.height >= 30 && !tile.querySelector('strong');
      }).length,
  );
  expect(blank).toBe(0);
});

test('closed holdings in an order that couldn’t be read are not shown in the last one; a failed page keeps its rows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let failing = false;
  let hold: Promise<void> | null = null;
  await page.route('**/api/history', async route => {
    const asked = route.request().postDataJSON();
    if (asked?.kind !== 'trades') return route.continue();
    await hold;
    if (failing) return route.fulfill({ status: 500, json: { error: 'Synthetic failure.' } });
    const row = {
      externalId: `P${asked.page}`,
      symbol: `PG${asked.page}`,
      name: `Synthetic page ${asked.page + 1}`,
      assetClass: 'Stock',
      currency: 'EUR',
      invested: '100.00',
      pnl: '1.00',
      openedAt: '2026-10-01',
      closedAt: '2026-10-02',
      quantity: 1,
      leverage: 1,
    };
    await route.fulfill({ json: { total: 60, page: asked.page, pages: 3, rows: [row] } });
  });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Closed', exact: true }).first().click();
  const source = page.locator('.closed-positions .card').first();
  await expect(source).toContainText('PG0');
  // The next page fails: the rows stay, under the page they are from.
  failing = true;
  await source.getByRole('button', { name: /^Next/ }).first().click();
  await expect(source.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(source).toContainText('PG0');
  failing = false;
  await source.getByRole('button', { name: 'Try again' }).click();
  await expect(source).toContainText('PG1');
  // Another order: the last one's rows are marked as waiting, and go when it can't be read.
  let release = () => {};
  hold = new Promise<void>(resolve => (release = resolve));
  failing = true;
  await choose(source, /^Sort/, 'Name A–Z');
  await expect(source.locator('.table-wrap')).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(source.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(source.locator('.table-wrap')).toHaveCount(0);
});
