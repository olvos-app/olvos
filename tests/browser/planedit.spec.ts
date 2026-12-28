// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The plan sheet keeps what was saved until Save: Cancel after changes saves nothing, through a reload too, and each
// line opens its optional limits only when it has one of its own.
import { expect, type Page, test } from './clock';
import { fitsWidth } from './setup';

const LINES = [
  { name: 'Sample ETF', symbol: 'VOO', accountIds: ['ibkr'], perBuy: 400, every: 'month', day: 1 },
  { name: 'Sample coin', symbol: 'BTC', accountIds: ['crypto'], perBuy: 50, every: 'month', day: 15, reserve: 30 },
];

async function openPlan(page: Page) {
  await page.goto('/#/planning');
  await page.locator('.plan-month-card').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  await expect(dialog.locator('.plan-line')).toHaveCount(LINES.length);
  return dialog;
}

test.beforeEach(async ({ page }) => {
  const saved = await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: LINES } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
});

test('Cancel after changing, adding and removing lines saves nothing, and reopening shows the saved plan', async ({
  page,
}) => {
  let saves = 0;
  page.on('request', request => {
    if (request.url().endsWith('/api/plan/save')) saves++;
  });
  let dialog = await openPlan(page);
  const first = dialog.locator('.plan-line').first();
  await first.getByRole('textbox', { name: /each buy/ }).fill('999');
  await dialog.getByRole('button', { name: /Add a line/ }).click();
  await dialog
    .locator('.plan-line')
    .nth(1)
    .getByRole('button', { name: /^Remove/ })
    .click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(saves).toBe(0);

  for (const step of ['reopened', 'reloaded']) {
    if (step === 'reloaded') await page.reload();
    dialog = await openPlan(page);
    const lines = dialog.locator('.plan-line');
    await expect(lines.first().getByRole('textbox', { name: /each buy/ }), step).toHaveValue(/^400/);
    await expect(lines.nth(1).getByRole('textbox', { name: /each buy/ }), step).toHaveValue(/^50/);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  expect(saves).toBe(0);
});

test('each line opens its own limits: one with a reserve shows it, one without stays folded', async ({ page }) => {
  const dialog = await openPlan(page);
  const [fund, coin] = [dialog.locator('.plan-line').first(), dialog.locator('.plan-line').nth(1)];
  await expect(fund.getByRole('textbox', { name: /In reserve/ })).toBeHidden();
  await expect(coin.getByRole('textbox', { name: /In reserve/ })).toBeVisible();
  await expect(coin.getByRole('textbox', { name: /In reserve/ })).toHaveValue(/^30/);
  // A reserve typed on the other line is saved with it, and opens that line's limits next time.
  await fund.locator('.plan-line-limits summary').click();
  await fund.getByRole('textbox', { name: /In reserve/ }).fill('20');
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  const again = await openPlan(page);
  await expect(
    again
      .locator('.plan-line')
      .first()
      .getByRole('textbox', { name: /In reserve/ }),
  ).toHaveValue(/^20/);
  await expect(
    again
      .locator('.plan-line')
      .first()
      .getByRole('textbox', { name: /In reserve/ }),
  ).toBeVisible();
});

// With amounts hidden, the month card, the plan comparison and the sheet's monthly total show no figure; the fields
// opened to edit keep their values, as every form does, since an amount can't be changed unseen.
test('hidden amounts mask the plan page and the sheet’s total, and the fields still edit', async ({ page }) => {
  const figure = /[$€£]\s?\d|\b\d{1,3}(,\d{3})*\.\d{2}\b/;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning');
  await expect(page.getByRole('region', { name: 'Plan against actual' }).locator('summary').first()).toBeVisible();
  await page.getByRole('button', { name: 'Hide amounts', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Show amounts', exact: true }).first()).toBeVisible();
  expect(await page.locator('main').innerText()).not.toMatch(figure);
  await page.locator('.plan-month-card').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  await expect(dialog.locator('.plan-line')).toHaveCount(LINES.length);
  const shown = await dialog.evaluate((element, inputs) => {
    const clone = element.cloneNode(true) as HTMLElement;
    for (const input of clone.querySelectorAll(inputs)) input.remove();
    return clone.innerText;
  }, '.plan-line input, .plan-line select');
  expect(shown).not.toMatch(figure);
  await expect(dialog.getByText(/•/).first()).toBeVisible();
  await expect(
    dialog
      .locator('.plan-line')
      .first()
      .getByRole('textbox', { name: /each buy/ }),
  ).toHaveValue(/^400/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Show amounts', exact: true }).first().click();
});

// Twelve lines with long names on a phone at Extra large text: the sheet scrolls inside itself, nothing runs off
// sideways, Save stays reachable, and every line comes back after a reload.
test('a plan of many long-named lines fits a phone at Extra large text and saves whole', async ({ page }) => {
  const long = (i: number) => `Example Global Equity Index Fund Accumulation Class ${i} Pension Series`;
  const many = Array.from({ length: 12 }, (_, i) => ({
    name: long(i + 1),
    symbol: i % 2 ? 'VOO' : 'BTC',
    accountIds: [i % 2 ? 'ibkr' : 'crypto'],
    perBuy: 10 + i,
    every: 'month',
    day: 1 + i,
  }));
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: many } })).ok()).toBeTruthy();
  expect(
    (await page.request.post('/api/preferences', { data: { values: { 'olvos-text-size': 'xlarge' } } })).ok(),
  ).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning');
  await page.locator('.plan-month-card').getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  await expect(dialog.locator('.plan-line')).toHaveCount(12);
  const sideways = () => fitsWidth(page);
  expect(await sideways()).toBe(true);
  // Nothing in the sheet is wider than the sheet.
  const wide = await dialog.evaluate(sheet => {
    const edge = sheet.getBoundingClientRect().right + 1;
    return [...sheet.querySelectorAll<HTMLElement>('input, select, button, strong, label')]
      .filter(element => element.getBoundingClientRect().right > edge)
      .map(element => element.textContent || element.getAttribute('aria-label') || element.tagName);
  });
  expect(wide).toEqual([]);
  // The last line is reached by scrolling the sheet, with Save still on screen.
  const last = dialog.locator('.plan-line').last();
  await last.getByRole('textbox', { name: /each buy/ }).scrollIntoViewIfNeeded();
  await last.getByRole('textbox', { name: /each buy/ }).fill('99');
  const save = dialog.getByRole('button', { name: 'Save plan' });
  await expect(save).toBeInViewport();
  await save.click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.locator('.plan-month-card').getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dialog.locator('.plan-line')).toHaveCount(12);
  await expect(
    dialog
      .locator('.plan-line')
      .last()
      .getByRole('textbox', { name: /each buy/ }),
  ).toHaveValue(/^99/);
  await expect(dialog.locator('.plan-line').first().locator('input').first()).toHaveValue(long(1));
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('a plan read for the last currency never shows under the new one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  let hold = false;
  const late: (() => void)[] = [];
  await page.route('**/api/plan', async route => {
    const { currency } = route.request().postDataJSON() as { currency: string };
    const answer = await route.fetch();
    const plan = await answer.json();
    // The euro answer is told apart by its amount and comes last.
    if (currency === 'EUR') plan.invest = 777;
    if (hold && currency === 'EUR') await new Promise<void>(done => late.push(done));
    await route.fulfill({ json: plan });
  });
  await page.goto('/#/planning/month');
  const invest = page.locator('.stat').filter({ hasText: 'Planned for October' });
  await expect(invest).toContainText('777');
  hold = true;
  // Asked again in euros, answered only after the dollars.
  await page.reload();
  await expect.poll(() => late.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('combobox', { name: 'Reporting currency', exact: true }).click();
  await page.getByRole('option', { name: 'USD', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(invest).toContainText('$');
  for (const answer of late) answer();
  await page.waitForTimeout(500);
  await expect(invest).toContainText('$');
  await expect(invest).not.toContainText('777');
});
