// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Day by day: a month of daily gains and losses as a calendar, in the Returns view.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth } from './setup';

for (const width of [1280, 390]) {
  test(`the calendar shows each day’s gain or loss at ${width}px, pages through the months and reads a day out`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/investments');
    await chooseView(page, 'Returns');
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Day by day' }) });
    await expect(card.locator('.gain-calendar-head h3')).toHaveText('October 2026');
    await expect(card.getByRole('button', { name: 'Later month', exact: true })).toBeDisabled();
    await expect(card.locator('.gain-calendar-sum')).toContainText(/\d+ days up, \d+ down/);
    const table = card.getByRole('table', { name: 'Daily gains and losses, October 2026', exact: true });
    await expect(table.getByRole('columnheader')).toHaveCount(7);
    const day = table.getByRole('button', { name: /^17 [+-]?\d+\.\d%, Saturday, October 17: [+-]€[\d,.]+$/ });
    await expect(day).toHaveAttribute('aria-pressed', 'false');
    await day.click();
    await expect(day).toHaveAttribute('aria-pressed', 'true');
    await expect(card.getByRole('status')).toHaveText(/^Saturday, October 17: [+-]€[\d,.]+ \([+-]?\d+\.\d%\)$/);
    await expect(table.getByRole('button', { name: /October 31/ })).toHaveCount(0);

    await card.getByRole('button', { name: 'Earlier month', exact: true }).click();
    await expect(card.locator('.gain-calendar-head h3')).toHaveText('September 2026');
    await expect(card.getByRole('status')).toHaveText('Choose a day to see its change.');
    await expect(
      card.getByRole('table', { name: 'Daily gains and losses, September 2026', exact: true }),
    ).toBeVisible();
    await expect(card.getByRole('button', { name: 'Later month', exact: true })).toBeEnabled();
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('figures in one currency are never shown under another while the new ones load', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/investments');
  await chooseView(page, 'Returns');
  const heading = page.getByRole('heading', { name: 'Day by day' });
  const sum = page.locator('.gain-calendar-sum strong');
  await expect(sum).toContainText('€');
  // Hold back the answer in the new currency: until it arrives, the calendar shows nothing rather than old figures.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let asked = false;
  await page.route('**/api/returns', async route => {
    const query = route.request().postDataJSON() ?? {};
    if (query.currency === 'USD' && query.daily) {
      asked = true;
      await held;
    }
    await route.continue();
  });
  const choose = async (code: string) => {
    await page.getByRole('button', { name: 'Display options', exact: true }).click();
    await page.getByRole('combobox', { name: 'Reporting currency', exact: true }).click();
    await page.getByRole('option', { name: code, exact: true }).click();
    await page.keyboard.press('Escape');
  };
  await choose('USD');
  await expect.poll(() => asked).toBe(true);
  await expect(heading).toHaveCount(0);
  release();
  await expect(sum).toContainText('$');
  await choose('EUR');
  await expect(sum).toContainText('€');
});

test('with deposits known only from a later day, month by month and the calendar start from that day', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Asked for everything, the answer has nothing to combine: one broker's deposits are known only from June.
  const asked: string[] = [];
  await page.route('**/api/returns', async route => {
    const query = route.request().postDataJSON() ?? {};
    asked.push(query.from);
    if (query.from === '2000-01-01') {
      return route.fulfill({
        json: {
          status: 'unknown',
          from: query.from,
          to: query.to,
          included: [],
          excluded: [{ name: 'Sample Broker', accountId: 'a1', knownFrom: '2026-06-01', reason: 'deposits' }],
        },
      });
    }
    // The retried answer still leaves a source out, so the card has one to name.
    const response = await route.fetch();
    const json = await response.json();
    json.excluded = [{ name: 'Sample Broker', accountId: 'a1', reason: 'no-values' }];
    await route.fulfill({ response, json });
  });
  await page.goto('/#/investments');
  await chooseView(page, 'Returns');
  const months = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Month by month' }) });
  await expect(months.getByText(/\d+ of \d+ months up/)).toBeVisible();
  // Why it is left out is said under Performance; here only which.
  await expect(months.getByText('Left out: Sample Broker.', { exact: true })).toBeVisible();
  await expect(months.getByText(/Importing older statements/)).toHaveCount(0);
  await expect(page.locator('.gain-calendar-head h3')).toHaveText('October 2026');
  expect(asked).toContain('2026-06-01');
  await expect(months.getByText('This needs daily values')).toHaveCount(0);
});

for (const [locale, first] of [
  ['en-US', 'Sun'],
  ['en-GB', 'Mon'],
] as const) {
  test.describe(`with a browser set to ${locale}`, () => {
    test.use({ locale });
    test(`the week starts on ${first}, as it does where the reader lives`, async ({ page }) => {
      await page.goto('/#/investments');
      await chooseView(page, 'Returns');
      const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Day by day' }) });
      await expect(card.getByRole('columnheader').first()).toHaveText(first);
    });
  });
}

test('Day by day puts every number in the same corner and outlines days still to come', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const grid = page.locator('.gain-calendar-grid');
  await grid.scrollIntoViewIfNeeded();
  const aligns = await grid
    .locator('td.gain-day:not(.outside)')
    .evaluateAll(cells => [...new Set(cells.map(cell => getComputedStyle(cell).textAlign))]);
  expect(aligns).toEqual(['start']);
  // And the same inset: a weekend day's number sits where a weekday's does.
  const insets = await grid
    .locator('tr')
    .nth(2)
    .locator('td.gain-day')
    .evaluateAll(cells =>
      cells.map(cell => {
        const number = cell.querySelector('.gain-day-number')!.getBoundingClientRect();
        return Math.round(number.left - cell.getBoundingClientRect().left);
      }),
    );
  expect(new Set(insets).size).toBe(1);
  // The clock stands on 20 October: the 21st onwards haven't happened.
  const future = grid.locator('td.gain-day.future');
  await expect(future.first()).toBeVisible();
  expect(await future.count()).toBe(11);
  expect(await future.first().evaluate(cell => getComputedStyle(cell).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
});
