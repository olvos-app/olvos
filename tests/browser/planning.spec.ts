// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The planning calculators: inputs, answers and what is kept.
import { barWidth } from './bars';
import { expect, test } from './clock';
import { choose as pickChoice, chosen, clearTyped, openInputs, openSchedule } from './controls';
import { loadWorkspace } from './setup';

test('planning: calculators start from sample numbers, update as you type, and survive a reload', async ({ page }) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  const end = page.locator('.stat', { hasText: 'End balance' });
  await expect(end).toBeVisible();
  await page.getByRole('textbox', { name: /Starting amount/ }).fill('10000');
  const before = await end.textContent();
  await page.getByRole('textbox', { name: /Yearly return/ }).fill('12');
  await expect(end).not.toHaveText(before!);

  await pickChoice(page, 'Planning', 'Retirement');
  await expect(page).toHaveURL(/planning\/retirement/);
  await expect(page.getByText('Chance it lasts')).toBeVisible();
  const range = page.getByRole('group', { name: 'Retirement scenario range', exact: true });
  await expect(range.getByRole('img')).toBeVisible();
  const point = range.getByRole('slider');
  await point.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(point).toHaveAttribute('aria-valuetext', /Lower scenario.*Upper scenario/);
  await expect(page.getByText('Financial independence')).toBeVisible();
  await expect(page.locator('.fire-level')).toHaveCount(3);
  await expect(page.getByRole('cell', { name: /^Cautious/ })).toBeVisible();

  await pickChoice(page, 'Planning', 'Debt');
  await page.getByRole('textbox', { name: /Amount owed/ }).fill('10000');
  await page.getByRole('textbox', { name: /Monthly payment/ }).fill('1');
  await expect(page.locator('.stat', { hasText: 'Paid off in' })).toContainText('never go down');

  await pickChoice(page, 'Planning', 'Choices');
  await expect(page.getByText(/comes out ahead/)).toBeVisible();
  await pickChoice(page, 'Planning', 'Debt');

  for (const tab of ['growth', 'retirement', 'goal', 'loan', 'choices']) {
    await page.goto(`/#/planning/${tab}`);
    await openInputs(page);
    await expect(page.getByRole('heading', { name: 'Planning', level: 1 })).toBeVisible();
    const broken = await page
      .locator('input')
      .evaluateAll(inputs => inputs.filter(i => /undefined|NaN/.test((i as HTMLInputElement).value)).length);
    expect(broken).toBe(0);
    expect(await page.getByRole('main').innerText()).not.toMatch(/undefined|NaN/);
  }
  await page.goto('/#/planning/loan');
  await openInputs(page);

  await page.reload();
  await openInputs(page);
  await expect(page.getByRole('textbox', { name: /Monthly payment/ })).toHaveValue('1');
  await page.getByRole('button', { name: 'Back to my numbers' }).click();
  await page.getByRole('button', { name: 'Clear what I typed', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /Monthly payment/ })).toHaveValue('500');
  // Planning numbers live on the server: the reset is saved there too.
  await expect.poll(async () => (await (await page.request.get('/api/planning/profile')).json()).values).toEqual({});
});

test('locked money: a pension stays out of what is spendable and shows when it opens', async ({ page }) => {
  const year = new Date().getFullYear();
  const account = (id: string, name: string, amount: string, lockedUntil?: number, availableOn?: string) => ({
    id,
    name,
    institution: 'Manual',
    kind: 'Investments',
    currency: 'EUR',
    amount,
    asOf: `${year}-01-01`,
    fx: '1',
    fxDate: `${year}-01-01`,
    ...(lockedUntil ? { lockedUntil } : {}),
    ...(availableOn ? { availableOn } : {}),
  });
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [
      account('free', 'Brokerage', '50000.00'),
      account('lock', 'Pension', '30000.00', year + 20),
      // Locked to a day later this year: the year alone would call it reachable.
      account('soon', 'Notice fund', '7000.00', year, `${year}-12-15`),
    ],
    transactions: [],
  });
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  await expect(page.getByRole('textbox', { name: /Invested today/ })).toHaveValue('50000');
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Locked money' }) });
  // A table row on a wide screen, a row that opens on a phone.
  const line = (name: string) => card.locator('tr, .phone-rows li').filter({ hasText: name });
  await expect(line('Notice fund')).toBeVisible();
  const pension = line('Pension');
  await expect(pension).toContainText(String(year + 20));
  await expect(pension).toContainText(/7%[,\s]*the plan’s/);
  const worth = pension.locator('td, .phone-row-value').last();
  const before = await worth.textContent();
  await card.getByRole('textbox', { name: /Pension: yearly return/ }).fill('3');
  await expect(pension).toContainText(/3%[,\s]*its own/);
  await expect(worth).not.toHaveText(before ?? '');
  await expect
    .poll(async () => (await (await page.request.get('/api/planning/profile')).json()).values['lockedRate:lock'])
    .toBe(3);
  for (const tile of ['Does it work?', 'Chance it lasts']) {
    await expect(page.locator('.stat', { hasText: tile })).toContainText('Enter your monthly spending in retirement');
  }
  await expect(page.getByText('You’re already there')).toHaveCount(0);
  await page.goto('/#/assets');
  await expect(page.getByText(`Locked until ${year + 20}`)).toBeVisible();
});

test('investment plan: from the holdings to what to do this month, with a minimum trade held in reserve', async ({
  page,
}) => {
  // The sample shows a plan of its own: start this one from an empty plan.
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } })).ok()).toBeTruthy();
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  await expect(dialog.getByRole('combobox', { name: 'Investment' }).first()).not.toHaveValue('');
  await dialog
    .getByRole('button', { name: /^Remove/ })
    .first()
    .click();
  const first = dialog.locator('.plan-line').first();
  // Text that isn't a number is kept and named, and the plan isn't saved with 0 in its place.
  const eachBuy = first.getByRole('textbox', { name: /each buy/ });
  await eachBuy.fill('not a number');
  await eachBuy.blur();
  await expect(eachBuy).toHaveValue('not a number');
  await expect(eachBuy).toHaveAttribute('aria-invalid', 'true');
  let saves = 0;
  page.on('request', request => {
    if (request.url().endsWith('/api/plan/save')) saves++;
  });
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(eachBuy).toBeFocused();
  await expect(dialog).toBeVisible();
  // Digits still being typed aren't marked, but a refused save marks them and keeps the mark on the field it focuses.
  await eachBuy.fill('1,234,5');
  await expect(eachBuy).not.toHaveAttribute('aria-invalid');
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(eachBuy).toBeFocused();
  await expect(eachBuy).toHaveAttribute('aria-invalid', 'true');
  expect(saves).toBe(0);
  await eachBuy.fill('100');
  await expect(eachBuy).not.toHaveAttribute('aria-invalid');
  // The optional limits are folded away on a line without them, and open on a press.
  const limits = first.locator('.plan-line-limits');
  await expect(first.getByRole('textbox', { name: /Minimum trade/ })).toBeHidden();
  await limits.locator('summary').click();
  await first.getByRole('textbox', { name: /Minimum trade/ }).fill('250');
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toHaveCount(0);
  // Saved with a minimum, the line opens with its limits in view.
  await page.reload();
  await page.locator('.plan-month-card').getByRole('button', { name: 'Edit', exact: true }).click();
  const again = page.getByRole('dialog', { name: 'Your investment plan' });
  await expect(
    again
      .locator('.plan-line')
      .first()
      .getByRole('textbox', { name: /Minimum trade/ }),
  ).toHaveValue(/250/);
  await expect(
    again
      .locator('.plan-line')
      .first()
      .getByRole('textbox', { name: /Minimum trade/ }),
  ).toBeVisible();
  await again.getByRole('button', { name: 'Cancel' }).click();
  await expect(again).toHaveCount(0);

  const row = page.locator('.plan-row').first();
  const planned = row.locator('.plan-row-action strong');
  // The list above says how each line is doing, so recording waits behind one line.
  await openSchedule(page);
  await expect(planned).toHaveText(/^Into reserve /);
  await expect(row).toContainText(/next trade in 2 months/);
  // An action, not a status: it records an amount for this month's plan, and says it changes nothing else.
  await row.getByRole('button', { name: 'Record a different amount' }).click();
  await expect(row).toContainText('For this month’s plan only: your holdings and synced records stay as they are.');
  await row.getByRole('textbox').fill('forty');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  await expect(planned).toHaveText(/^Into reserve /);
  await row.getByRole('textbox').fill('40');
  await row.getByRole('button', { name: 'Save' }).click();
  // The person's own plan, not an instruction to trade: no imperative, and in plain ink, not a gain's colour.
  await expect(planned).toHaveText(/^Planned \D?40/);
  await expect(planned).not.toHaveClass(/positive/);
  expect(await planned.evaluate(el => getComputedStyle(el).color)).toBe(
    await row.evaluate(el => getComputedStyle(el).color),
  );
  await row.getByRole('button', { name: 'Back to the plan' }).click();
  await expect(planned).toHaveText(/^Into reserve /);
});

test('the month’s plan says its figure once, and set aside only when it differs', async ({ page }) => {
  const line = { name: 'Sample ETF', perBuy: 100, every: 'month', day: 25 };
  const save = (minTrade: number) =>
    page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [{ ...line, minTrade }] } });
  expect((await save(0)).ok()).toBeTruthy();
  await page.goto('/#/planning/month');
  await page.reload();
  const month = page.locator('.stat').filter({ hasText: 'Planned for October' });
  await expect(month).toContainText(/100[.,]00/);
  await expect(month).not.toContainText('set aside');
  await expect(page.locator('.plan-row-action strong')).toHaveText(/^Planned \D?100[.,]00/);
  // Waiting for a minimum trade, nothing is planned to buy yet, so what's set aside is said.
  expect((await save(250)).ok()).toBeTruthy();
  await page.reload();
  await expect(month).toContainText(/100[.,]00 set aside this month/);
});

test('investment plan: weekly buys on a chosen day, a budget split by weight, and the month drawn day by day', async ({
  page,
}) => {
  // The plan lives outside the workspace: start this one from an empty plan.
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } })).ok()).toBeTruthy();
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  const lines = dialog.locator('.plan-line');
  while ((await lines.count()) > 2) {
    await dialog
      .getByRole('button', { name: /^Remove/ })
      .last()
      .click();
  }
  const weekly = lines.first();
  await weekly.getByRole('combobox', { name: /how often/ }).click();
  await page.getByRole('option', { name: 'Every week', exact: true }).click();
  await weekly.getByRole('combobox', { name: /buys on/ }).click();
  await page.getByRole('option', { name: 'Friday', exact: true }).click();
  const monthly = lines.nth(1);
  await monthly.getByRole('combobox', { name: /buys on/ }).click();
  await page.getByRole('option', { name: 'The 15th', exact: true }).click();

  // A budget of 1,000 a month, split 60/40: the weekly line buys about a tenth of the 400 each Friday.
  await dialog.getByRole('button', { name: 'Split a budget by weight' }).click();
  await dialog.getByRole('textbox', { name: 'Budget to split' }).fill('1000');
  await weekly.getByRole('textbox', { name: /weight/ }).fill('40');
  await monthly.getByRole('textbox', { name: /weight/ }).fill('50');
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog.getByRole('alert')).toContainText('add up to 90%');
  await monthly.getByRole('textbox', { name: /weight/ }).fill('60');
  await expect(weekly).toContainText(/91[.,]99/);
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toHaveCount(0);

  // October 2026 (the test clock) has five Fridays: 2, 9, 16, 23 and 30.
  const row = page.locator('.plan-row').first();
  await expect(row).toContainText('Every Friday');
  await expect(row).toContainText('5 buys this month');
  const days = page.getByRole('group', { name: 'Buys in October', exact: true });
  // At rest the read-out shows the next buy after the 20th: Friday the 23rd.
  const readout = page.locator('.buy-days .month-readout');
  await expect(readout).toContainText('23');
  // Too narrow for 31 targets a finger can hit, the chart is one, read with the arrow keys (monthbars.spec.ts).
  if ((await barWidth(days)) < 24) {
    await expect(days.getByRole('button')).toHaveCount(0);
    await days.getByRole('slider').focus();
    await page.keyboard.press('End');
    await expect(readout).toContainText('31');
    await page.keyboard.press('ArrowLeft');
    await expect(readout).toContainText('30');
  } else {
    await expect(days.getByRole('button')).toHaveCount(31);
  }
  await expect(page.locator('.stat').filter({ hasText: 'Next planned buy' })).toContainText(/91[.,]99/);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Budget to split' })).toHaveValue('1000');
  await expect(lines.first().getByRole('textbox', { name: /weight/ })).toHaveValue('40');
});

test('investment plan: every few weeks or months, a weekday of the month, and the month’s last day', async ({
  page,
}) => {
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } })).ok()).toBeTruthy();
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  const lines = dialog.locator('.plan-line');
  while ((await lines.count()) > 3) {
    await dialog
      .getByRole('button', { name: /^Remove/ })
      .last()
      .click();
  }
  const pick = async (line: number, field: RegExp, option: string) => {
    await lines.nth(line).getByRole('combobox', { name: field }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await pick(0, /how often/, 'Every 3 months');
  await pick(0, /Which day/, 'First');
  await pick(0, /Weekday/, 'Monday');
  await pick(1, /how often/, 'Every 3 weeks');
  await pick(1, /buys on/, 'Monday');
  await pick(2, /buys on/, 'Last day of the month');
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toHaveCount(0);

  const rows = page.locator('.plan-row');
  await expect(rows.nth(0)).toContainText('On the first Monday every 3 months');
  await expect(rows.nth(1)).toContainText('Every 3 weeks on Monday');
  await expect(rows.nth(2)).toContainText('On the last day of each month');
  // Chosen in October (the test clock): the quarterly line buys on 5 October, the month-end one on the 31st.
  const saved = await (await page.request.post('/api/plan', { data: { currency: 'EUR' } })).json();
  const [quarterly, threeWeeks, monthEnd] = saved.rows;
  expect([quarterly.interval, quarterly.nth, quarterly.day]).toEqual([3, 1, 1]);
  expect(quarterly.buys.map((b: { date: string }) => b.date)).toEqual(['2026-10-05']);
  expect(threeWeeks.interval).toBe(3);
  expect(monthEnd.buys.map((b: { date: string }) => b.date)).toEqual(['2026-10-31']);

  // Opening the plan again shows each schedule as it was chosen.
  await page.getByRole('button', { name: /Edit/ }).first().click();
  await expect(lines.nth(0).getByRole('combobox', { name: /how often/ })).toContainText('Every 3 months');
  await expect(lines.nth(0).getByRole('combobox', { name: /Which day/ })).toContainText('First');
  await expect(lines.nth(2).getByRole('combobox', { name: /buys on/ })).toContainText('Last day of the month');
});

test('a link to a tool outside the chosen view still opens it, and adds its tab', async ({ page }) => {
  await page.goto('/#/planning');
  const choose = async (name: string) => {
    await page.getByRole('button', { name: 'Customise', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Customise this page', exact: true });
    const view = dialog.getByRole('combobox', { name: 'Page view', exact: true });
    await expect(view.or(dialog.getByRole('group', { name: 'Page view', exact: true }))).toBeVisible();
    if (await view.count()) {
      await view.click();
      await page.getByRole('option', { name, exact: true }).click();
    } else {
      await dialog
        .getByRole('group', { name: 'Page view', exact: true })
        .getByRole('button', { name, exact: true })
        .click();
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  };
  await choose('This month');
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  await expect(page.getByText('Chance it lasts')).toBeVisible();
  await expect.poll(() => chosen(page, 'Planning')).toBe('Retirement');
  await page.goto('/#/planning');
  await choose('Everything');
});

test('on phones, Add a goal stays in its heading and a dialog keeps its actions at the bottom of the sheet', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Bottom sheets are a phone layout');
  await page.goto('/#/planning/goal');
  await openInputs(page);
  const add = page.locator('button.text-button', { hasText: 'Add a goal' });
  await expect(page.getByText(/link the accounts that hold it and progress follows/)).toBeVisible();
  await expect(add).toHaveCount(0);
  await page.getByRole('button', { name: 'Track this goal' }).click();
  const first = page.getByRole('dialog', { name: 'Add a goal' });
  await first.getByRole('textbox', { name: 'Name' }).fill('Sample trip');
  await first.getByRole('button', { name: 'Save goal' }).click();
  await expect(first).toHaveCount(0);
  await expect(add).toBeVisible();
  // In the page, not floating over it.
  expect(await add.evaluate(el => getComputedStyle(el).position)).not.toBe('fixed');
  const viewport = page.viewportSize()!;
  await add.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Save goal', exact: true });
  await expect(save).toBeVisible();
  expect((await save.boundingBox())!.y + (await save.boundingBox())!.height).toBeLessThanOrEqual(viewport.height);
  expect((await save.boundingBox())!.y).toBeGreaterThan(viewport.height * 0.5);
});

test('the new quick calculators answer from shared inputs: real return, income, dividends, loans and a car', async ({
  page,
}) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await expect(page.getByRole('heading', { name: 'What does it grow after inflation?' })).toBeVisible();
  await expect(page.getByText('4.9% a year', { exact: true })).toBeVisible(); // 7% return, 2% inflation
  await page.goto('about:blank');
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  await expect(page.getByRole('heading', { name: 'Income from your investments' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Living on dividends' })).toBeVisible();
  await page.goto('about:blank');
  await page.goto('/#/planning/loan');
  await openInputs(page);
  const loans = page.locator('.card', { has: page.getByRole('heading', { name: 'Which loan costs less?' }) });
  await expect(loans).toContainText(/The (first|second), by /);
  await page.goto('about:blank');
  await page.goto('/#/planning/choices');
  await openInputs(page);
  const car = page.locator('.card', { has: page.getByRole('heading', { name: 'Monthly car cost' }) });
  await expect(car).toContainText(/a month/);
  await expect(car).toContainText(/Share of usual monthly income: \d+%/);
  const paid = car.getByRole('textbox', { name: 'Paid up front' });
  await paid.fill('100');
  await expect(car).toContainText(/A €0(\.00)? loan payment/);
});

test('on a narrow screen a calculator shows its answers first, its inputs folded under them', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/growth');
  const answer = page.locator('.stat', { hasText: 'End balance' });
  await expect(answer).toBeInViewport();
  const inputs = page.locator('details.plan-inputs');
  // Folded, with the values that drive the answer in its summary.
  await expect(inputs.locator('> summary')).toContainText('Assumptions');
  await expect(inputs.locator('> summary .chip')).toHaveCount(3);
  const input = page.getByRole('textbox', { name: /Starting amount/ });
  await expect(input).toBeHidden();
  expect((await answer.boundingBox())!.y).toBeLessThan((await inputs.boundingBox())!.y);
  // One activation opens the inputs; a change updates the answer and keeps the focus.
  await inputs.locator('> summary').click();
  await expect(input).toBeVisible();
  const before = await answer.textContent();
  await input.fill('20000');
  await expect(answer).not.toHaveText(before!);
  await expect(input).toBeFocused();
  // Wide again: the form sits beside the answers, open.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('section.plan-form').getByRole('textbox', { name: /Starting amount/ })).toBeVisible();
});

test('retirement shows its savings chart right after the answers, before life events and the rest', async ({
  page,
}) => {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/#/planning/retirement');
    const top = async (name: string) => {
      const heading = page.getByRole('heading', { name, exact: true });
      await expect(heading).toBeVisible();
      // Read once it has settled: a re-render can leave it without a box for a moment.
      let y: number | null = null;
      await expect.poll(async () => (y = (await heading.boundingBox())?.y ?? null)).not.toBeNull();
      return y!;
    };
    const chart = await top('Your savings by age');
    expect(chart).toBeGreaterThan((await page.locator('.stat', { hasText: 'Chance it lasts' }).boundingBox())!.y);
    expect(chart).toBeLessThan(await top('Life events'));
    expect(chart).toBeLessThan(await top('Financial independence'));
  }
});

test('retirement as a couple: the partner’s years and saving join the plan, and the choice is kept', async ({
  page,
}) => {
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  const couple = page.getByRole('switch', { name: 'Plan as a couple', exact: true });
  await expect(page.getByRole('textbox', { name: /Partner’s age/ })).toHaveCount(0);
  await couple.click();
  await page.getByRole('textbox', { name: /^Your age/ }).fill('40');
  await page.getByRole('textbox', { name: /^Retire at/ }).fill('60');
  await page.getByRole('textbox', { name: /Partner’s age/ }).fill('38');
  await page.getByRole('textbox', { name: /Partner’s retirement age/ }).fill('65');
  // The last of them retires when the partner is 65: the person is 67 then.
  await expect(page.locator('.stat', { hasText: 'When you’re both retired, at 67' })).toBeVisible();
  // The cases give the balance of the same age.
  const cell = page.locator('.differ-table tbody tr').first().locator('td').nth(1);
  await expect(cell).toHaveAttribute('data-label', 'When you’re both retired, at 67');
  await page.reload();
  await openInputs(page);
  await expect(page.getByRole('switch', { name: 'Plan as a couple', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('textbox', { name: /Partner’s retirement age/ })).toHaveValue('65');
  await page.getByRole('switch', { name: 'Plan as a couple', exact: true }).click();
  await expect(page.locator('.stat', { hasText: 'At 60' })).toBeVisible();
});

test('an empty retirement plan waits for its numbers instead of claiming it works', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  for (const name of [/^Invested today/, /^Saved each month/, /^Monthly spending in retirement/]) {
    await page.getByRole('textbox', { name }).fill('0');
  }
  await expect(page.locator('.stat', { hasText: 'Chance it lasts' })).toContainText('—');
  await expect(
    page.getByText('Enter what you have invested or save each month to see how your savings could grow.'),
  ).toBeVisible();
  const outcomes = page.locator('table', { has: page.getByRole('columnheader', { name: 'Free to stop at' }) });
  await expect(outcomes.getByRole('cell', { name: 'Yes', exact: true })).toHaveCount(0);
  await clearTyped(page);
  await expect(page.locator('.stat', { hasText: 'Chance it lasts' })).toContainText('%');
});

test('debt and growth with nothing entered ask for the numbers instead of answering “now” or zero', async ({
  page,
}) => {
  await page.goto('/#/planning/loan');
  await openInputs(page);
  await page.getByRole('textbox', { name: /^Amount owed/ }).fill('0');
  await expect(page.locator('.stat-answer')).toContainText('Nothing owed');
  await expect(page.locator('.stat-answer')).toContainText('Enter what you owe');
  // The monthly payment asks for the amount too, instead of answering €0 a month.
  await expect(page.getByText(/€0(\.00)? a month/)).toHaveCount(0);
  await expect(page.getByText(/of payments/)).toHaveCount(0);
  await clearTyped(page);
  await page.goto('/#/planning/growth');
  await openInputs(page);
  for (const name of [/^Starting amount/, /^Added each month/]) await page.getByRole('textbox', { name }).fill('0');
  await expect(page.getByText('Enter a starting amount or what you add each month to see it grow.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Year by year' })).toHaveCount(0);
  await clearTyped(page);
  await expect(page.getByRole('heading', { name: 'Year by year' })).toBeVisible();
});

test('investment plan: the investment is picked from what you hold, or from the search, and fills in where it’s held', async ({
  page,
}) => {
  // The plan lives outside the workspace: start this one from an empty plan.
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } })).ok()).toBeTruthy();
  await page.route('**/api/markets/search', route =>
    route.fulfill({
      json: {
        online: true,
        results: [
          {
            symbol: 'SYNTHX',
            name: 'Synthetic Index Fund',
            kind: 'ETF',
            exchange: 'XAMS',
            currency: 'EUR',
            isin: null,
          },
        ],
      },
    }),
  );
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  await dialog.getByRole('button', { name: 'Add a line', exact: true }).click();
  const line = dialog.locator('.plan-line').last();
  const field = line.getByRole('combobox', { name: 'Investment' });
  await field.fill('AAP');
  const list = page.getByRole('listbox', { name: 'Investment suggestions' });
  const held = list.getByRole('group', { name: 'You hold' });
  await expect(held.getByRole('option', { name: /^AAPL/ })).toBeVisible();
  await held.getByRole('option', { name: /^AAPL/ }).click();
  await expect(field).toHaveValue('AAPL');
  await expect(line.getByText('Buys AAPL')).toBeVisible();
  await expect(
    line.getByRole('group', { name: 'Accounts to compare' }).getByRole('checkbox', { checked: true }),
  ).not.toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add a line', exact: true }).click();
  const other = dialog.locator('.plan-line').last().getByRole('combobox', { name: 'Investment' });
  await other.fill('SYNTH');
  await expect(
    list.getByRole('group', { name: 'Other assets' }).getByRole('option', { name: /^SYNTHX/ }),
  ).toBeVisible();
  await other.press('ArrowDown');
  await other.press('Enter');
  await expect(other).toHaveValue('SYNTHX');
  await expect(dialog.locator('.plan-line').last().getByText('Buys SYNTHX')).toBeVisible();
  await other.fill('Rainy day fund');
  await other.press('Tab');
  await expect(other).toHaveValue('Rainy day fund');
});

test('investment plan: a line is bought in its own currency, kept on saving and shown on its amounts', async ({
  page,
}) => {
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } })).ok()).toBeTruthy();
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  const lines = dialog.locator('.plan-line');
  while ((await lines.count()) > 1) {
    await dialog
      .getByRole('button', { name: /^Remove/ })
      .first()
      .click();
  }
  const line = lines.first();
  await line.getByRole('combobox', { name: 'Investment' }).fill('Dollar fund');
  await line.getByRole('combobox', { name: /^Currency Dollar fund is bought in/ }).click();
  await page.getByRole('option', { name: 'USD', exact: true }).click();
  await line.getByRole('textbox', { name: /each buy/ }).fill('120');
  await expect(line.locator('.plan-input', { has: page.getByRole('textbox', { name: /each buy/ }) })).toContainText(
    'USD',
  );
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await (await page.request.post('/api/plan', { data: { currency: 'EUR' } })).json();
  expect(
    saved.nativeLines.map((l: { name: string; currency: string; perBuy: number }) => [l.name, l.currency, l.perBuy]),
  ).toEqual([['Dollar fund', 'USD', 120]]);
});

test('retirement: savings by age keep the median readable, the best scenarios running off the top, said under it', async ({
  page,
}) => {
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  const card = page.locator('.card', { hasText: 'Your savings by age' });
  await expect(card.locator('svg.capped')).toBeVisible();
  await expect(card.getByText(/^At best up to /)).toBeVisible();
});

test('values changed one right after another all stay, also after a reload', async ({ page }) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  const start = page.getByRole('textbox', { name: /Starting amount/ });
  const rate = page.getByRole('textbox', { name: /Yearly return/ });
  await expect(start).toBeVisible();
  // No pause between the two changes, as a fast typist or an autofill makes.
  await page.evaluate(() => {
    const set = (label: RegExp, value: string) => {
      const input = [...document.querySelectorAll<HTMLLabelElement>('label.plan-field')]
        .find(l => label.test(l.textContent ?? ''))
        ?.querySelector('input');
      if (!input) throw Error(`No field ${label}`);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set(/Starting amount/, '123456');
    set(/Yearly return/, '3');
  });
  await expect(start).toHaveValue('123456');
  await expect(rate).toHaveValue('3');
  await page.reload();
  await openInputs(page);
  await expect(page.getByRole('textbox', { name: /Starting amount/ })).toHaveValue('123456');
  await expect(page.getByRole('textbox', { name: /Yearly return/ })).toHaveValue('3');
});

test('a value that arrives while a field is being typed in never mixes with what was typed', async ({ page }) => {
  // The saved plan answers late, after the person has selected the field's text and before they type over it.
  expect((await page.request.post('/api/planning/profile', { data: { values: { start: 55555 } } })).ok()).toBeTruthy();
  let release = () => {};
  const held = new Promise<void>(done => (release = done));
  await page.route('**/api/planning/profile', async route => {
    if (route.request().method() === 'GET') await held;
    await route.fallback();
  });
  await page.goto('/#/planning/growth');
  await openInputs(page);
  const start = page.getByRole('textbox', { name: /Starting amount/ });
  await start.click();
  await start.press('ControlOrMeta+a');
  release();
  await page.waitForResponse('**/api/planning/profile');
  await page.waitForTimeout(300);
  await start.pressSequentially('1600000');
  await expect(start).toHaveValue('1600000');
  // Leaving the field keeps what was typed.
  await page.getByRole('textbox', { name: /Yearly return/ }).click();
  await expect(start).toHaveValue('1600000');
});

test('retiring before a pension frees up: a gap to bridge, not money running out', async ({ page }) => {
  const year = new Date().getFullYear();
  const account = (id: string, name: string, amount: string, lockedUntil?: number) => ({
    id,
    name,
    institution: 'Manual',
    kind: 'Investments',
    currency: 'EUR',
    amount,
    asOf: `${year}-01-01`,
    fx: '1',
    fxDate: `${year}-01-01`,
    ...(lockedUntil ? { lockedUntil } : {}),
  });
  await loadWorkspace(page, {
    version: 1,
    demo: false,
    accounts: [account('free', 'Brokerage', '50000.00'), account('lock', 'Pension', '3000000.00', year + 25)],
    transactions: [],
  });
  // At 35, retiring at 40 on 3,000 a month: the brokerage lasts a year or so; the pension frees up at 60.
  const profile = { age: 35, retireAge: 40, spend: 3000, monthly: 0 };
  expect((await page.request.post('/api/planning/profile', { data: { values: profile } })).ok()).toBeTruthy();
  await page.goto('/#/planning/retirement');
  await openInputs(page);
  const tile = page.locator('.stat', { hasText: 'Does it work?' });
  await expect(tile).toContainText(/Short from 4\d to 60/);
  await loadWorkspace(page);
});

test('growth tells its three returns apart by line pattern, matched in the legend', async ({ page }) => {
  await page.goto('/#/planning/growth');
  const chart = page.locator('.card', { has: page.getByRole('heading', { name: 'Balance over time', exact: true }) });
  await expect(chart.locator('path[stroke-dasharray="0 5"]').first()).toBeAttached();
  await expect(chart.locator('path[stroke-dasharray="9 4 0 4"]').first()).toBeAttached();
  // An estimate's dashes stay its own.
  await expect(chart.locator('path[stroke-dasharray="6 5"]')).toHaveCount(0);
  await expect(chart.locator('.plot-legend i.dots')).toHaveCount(1);
  await expect(chart.locator('.plot-legend i.dashdot')).toHaveCount(1);
});

test('typed amounts are read as written: grouping never becomes decimals, and text that isn’t a number is never saved', async ({
  page,
}) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  const start = page.getByRole('textbox', { name: /Starting amount/ });
  await page.getByRole('textbox', { name: /Added each month/ }).fill('0');
  await page.getByRole('textbox', { name: /Yearly return/ }).fill('0');
  await page.getByRole('textbox', { name: /^Years/ }).fill('1');
  await start.fill('1,234');
  await expect(page.locator('.stat', { hasText: 'End balance' })).toContainText('€1.2K');

  await start.fill('not a number');
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Enter a number.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Save as my plan|Replace with these numbers/ })).toBeDisabled();
  await start.fill('1e308');
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('main')).not.toContainText('∞');
  await start.fill('2500');
  await expect(start).not.toHaveAttribute('aria-invalid');
  await expect(page.getByRole('button', { name: /Save as my plan|Replace with these numbers/ })).toBeEnabled();

  // "2M" is not two; and a field left invalid on another tool never keeps saving blocked.
  await start.fill('2M');
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await page.goto('/#/planning/retirement');
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await expect(start).not.toHaveAttribute('aria-invalid');
  await expect(page.getByRole('button', { name: /Save as my plan|Replace with these numbers/ })).toBeEnabled();
});

test('a broken bookmark opens its page instead of a blank window', async ({ page }) => {
  await page.goto('/#/assets/%E0%A4%A');
  await expect(page.getByRole('heading', { name: 'Accounts & assets', level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Accounts & assets', level: 1 })).toBeVisible();
});

test('growth assumptions that compound past any real amount show no figure, never infinity', async ({ page }) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await page.getByRole('textbox', { name: /Starting amount/ }).fill('1000000000000');
  await page.getByRole('textbox', { name: /Added each month/ }).fill('0');
  await page.getByRole('textbox', { name: /Yearly return/ }).fill('999');
  await page.getByRole('textbox', { name: /^Years/ }).fill('100');
  await page.locator('summary', { hasText: 'More assumptions' }).click();
  await page.getByRole('textbox', { name: /Inflation/ }).fill('-99');
  const end = page.locator('.stat', { hasText: 'End balance' });
  await expect(end).toContainText('grow past any real amount');
  await expect(page.locator('main')).not.toContainText('∞');
  await expect(page.locator('main')).not.toContainText('NaN');
});

test('on a phone the plan sheet scrolls once: its lines have no scroller of their own', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await page.request.post('/api/plan/save', { data: { currency: 'EUR', lines: [] } })).ok()).toBeTruthy();
  await page.goto('/#/planning');
  await page.getByRole('button', { name: 'Set up my plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  const lines = dialog.locator('.plan-lines');
  await expect(lines).toBeVisible();
  const style = await lines.evaluate(el => getComputedStyle(el).overflowY);
  expect(style).toBe('visible');
  // A sheet's last line and Add a line are reached by scrolling the sheet itself.
  await dialog.getByRole('button', { name: 'Add a line', exact: true }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('button', { name: 'Add a line', exact: true })).toBeInViewport();
});

test('the debt tool keeps its answer in place when the payment is below the interest, and has none for a refused rate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/loan');
  await openInputs(page);
  await page.getByRole('textbox', { name: /^Amount owed/ }).fill('20000');
  await page
    .getByRole('textbox', { name: /^Yearly interest/ })
    .first()
    .fill('6');
  await page.getByRole('textbox', { name: /^Monthly payment/ }).fill('50');
  const paidOff = page.locator('.stat', { hasText: 'Paid off in' });
  await expect(paidOff).toContainText('Never');
  await expect(paidOff).toContainText('doesn’t cover the monthly interest');
  // The answer leads even when it is "never"; what is owed stands beside it.
  await expect(page.locator('.stat-answer')).toContainText('Never');
  await expect(page.locator('.stats.answer')).toContainText('Amount owed');
  // An extra payment that does bring it down says how long that takes, with no saving against a loan that never ends.
  const extra = page.getByRole('textbox', { name: /^Extra each month/ });
  await extra.fill('400');
  await expect(page.locator('.stat-answer')).toContainText('Never');
  await expect(page.locator('.stat', { hasText: /^With .* extra/ })).toContainText(/years?/);
  await expect(page.locator('.stats.answer')).not.toContainText('You’d save');
  await expect(page.locator('.stats.answer')).not.toContainText("You'd save");
  await extra.fill('0');
  // A rate below zero isn't taken, and nothing is worked out as if it were 0%.
  await page
    .getByRole('textbox', { name: /^Yearly interest/ })
    .first()
    .fill('-2');
  await expect(page.getByText('Not below 0.')).toBeVisible();
  await expect(page.locator('.stat-answer')).toContainText('Fix the number marked');
  await expect(page.getByText(/interest$/).filter({ hasText: '€0 interest' })).toHaveCount(0);
  await page
    .getByRole('textbox', { name: /^Yearly interest/ })
    .first()
    .fill('6');
  await page.getByRole('textbox', { name: /^Monthly payment/ }).fill('500');
  await expect(paidOff).toContainText(/years?/);
});

test('numbers typed in on one planning tool aren’t counted on another', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/growth');
  await openInputs(page);
  await page.getByRole('textbox', { name: /^Starting amount/ }).fill('12345');
  await page.goto('/#/planning/loan');
  await expect(page.locator('.stat-answer')).toBeVisible();
  await expect(page.getByText(/numbers? typed in/)).toHaveCount(0);
  await page.goto('/#/planning/growth');
  // A reload starts with the inputs closed, where the count shows.
  await page.reload();
  await expect(page.getByText('1 number typed in')).toBeVisible();
  await clearTyped(page);
});

test('Planning waits for the average month: no answer worked out from nothing saved or spent', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let state: 'held' | 'failed' | 'open' = 'held';
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  // The plan gives the saving and the usual month the spending: neither is read yet.
  for (const path of ['cashflow/months', 'plan']) {
    await page.route(`**/api/${path}`, async route => {
      if (state === 'held') await held;
      if (state === 'failed') return route.fulfill({ status: 500, json: { error: 'Synthetic failure' } });
      return route.fallback();
    });
  }
  await page.goto('/#/planning/goal');
  const panel = page.locator('.stats.answer');
  await expect(panel.locator('.stat-answer')).toContainText('Reading your average month…');
  await expect(page.locator('main')).not.toContainText('€0 a month');
  await expect(page.locator('main')).not.toContainText('0.0 months');
  // What the deadline needs doesn't rest on the average month, so it stands.
  await expect(panel).toContainText('a month');
  await page.goto('/#/planning/retirement');
  await expect(panel.locator('.stat-answer')).toContainText('Reading your average month…');
  // The cards keep their room, with nothing drawn in them.
  await expect(page.locator('.plan-tool .held').first()).toBeVisible();
  await expect(page.locator('.plan-tool .time-chart').filter({ visible: true })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Starting from nothing');
  // The read fails: the answers still wait, and say why, until it comes back.
  state = 'failed';
  release();
  await expect(panel.locator('.stat-answer')).toContainText('Your average month couldn’t be loaded');
  state = 'open';
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await expect(panel.locator('.stat-answer')).not.toContainText('average month');
  await expect(panel).toContainText(/\d+%/);
});

test('a plan that couldn’t be read is said so, and the usual month never stands in for it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let broken = true;
  await page.route('**/api/plan', route =>
    broken ? route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }) : route.fallback(),
  );
  await page.goto('/#/planning/growth');
  const answer = page.locator('.stat-answer');
  await expect(answer).toContainText('Your investment plan couldn’t be loaded');
  await expect(page.getByText(/Couldn’t load your investment plan/)).toBeVisible();
  broken = false;
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await expect(answer).toContainText('€');
  // What a person types is theirs, whatever couldn't be read.
  broken = true;
  await page.reload();
  await expect(answer).toContainText('Your investment plan couldn’t be loaded');
  await page.locator('details.plan-inputs > summary').click();
  await page.getByRole('textbox', { name: /^Added each month/ }).fill('300');
  await expect(answer).toContainText('€');
  await clearTyped(page);
  await expect(answer).toContainText('Your investment plan couldn’t be loaded');
});

test('a return that compounds past any real amount shows no figures in Retirement, and its table reads as rows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/retirement');
  const differ = page.locator('.differ-table');
  await expect(differ).toBeVisible();
  await differ.scrollIntoViewIfNeeded();
  // On a phone a case is one block: its name over its three labelled figures, nothing cut at the card's edge.
  await expect(differ.locator('thead')).toBeHidden();
  const wrap = page.locator('.table-wrap').filter({ has: differ });
  expect(await wrap.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  await page.locator('summary').filter({ hasText: 'Assumptions' }).first().click();
  await page.locator('summary').filter({ hasText: 'More assumptions' }).click();
  const rate = page.getByLabel(/Yearly return/).first();
  await rate.fill('500');
  await rate.blur();
  await expect(page.getByText('These assumptions grow past any real amount.', { exact: false })).toBeVisible();
  await expect(page.locator('.differ-table')).toHaveCount(0);
  expect(await page.locator('main').innerText()).not.toMatch(/\d{1,3}(,\d{3}){5,}/);
});

test('which loan costs less is the same answer with amounts hidden', async ({ page }) => {
  await page.goto('/#/planning/loan');
  const loans = page.locator('.card', { has: page.getByRole('heading', { name: 'Which loan costs less?' }) });
  await expect(loans).toContainText(/The (first|second), by /);
  const cheaper = /The (first|second), by /.exec(await loans.innerText())![0];
  await page.keyboard.press('Shift+H');
  await expect(loans).toContainText('•••••');
  await expect(loans).toContainText(cheaper);
});

test('on a phone, numbers typed into Planning say so under the closed inputs, with the way back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/growth');
  const inputs = page.locator('details.plan-inputs');
  await expect(inputs).toBeVisible();
  const changed = page.locator('.plan-changed');
  await expect(changed).toHaveCount(0);
  await inputs.locator('> summary').click();
  const years = inputs.getByRole('spinbutton', { name: /Years/ }).or(inputs.getByLabel(/Years/)).first();
  await years.fill('25');
  await years.blur();
  await inputs.locator('> summary').click();
  await expect(changed).toContainText('1 number typed in');
  await changed.getByRole('button', { name: 'Back to my numbers' }).click();
  await page.getByRole('button', { name: 'Clear what I typed' }).filter({ visible: true }).click();
  await expect(changed).toHaveCount(0);
});

test('at 360 px Retirement’s If returns differ keeps every answer whole', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/planning/retirement');
  const table = page.locator('.differ-table');
  await expect(table).toBeVisible();
  await table.scrollIntoViewIfNeeded();
  await expect(table.locator('td').first()).toBeVisible();
  const cut = await table
    .locator('td')
    .evaluateAll(cells => cells.filter(c => c.scrollWidth > c.clientWidth + 1).map(c => c.textContent));
  expect(cut).toEqual([]);
  expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
});

test('investment plan: entering amounts instead of a budget starts from what the budget came to', async ({ page }) => {
  const line = (name: string, weight: number, perBuy: number) => ({
    name,
    group: '',
    assetClass: 'ETF',
    every: 'month',
    day: 1,
    perBuy,
    minTrade: 0,
    weight,
  });
  const plan = {
    currency: 'EUR',
    lines: [line('First fund', 50, 50), line('Second fund', 50, 50)],
    split: { amount: 100, every: 'month' },
  };
  expect((await page.request.post('/api/plan/save', { data: plan })).ok()).toBeTruthy();
  await page.goto('/#/planning/month');
  await page.reload();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Your investment plan' });
  await dialog.getByRole('textbox', { name: 'Budget to split' }).fill('200');
  await dialog.getByRole('textbox', { name: 'First fund weight' }).fill('75');
  await dialog.getByRole('textbox', { name: 'Second fund weight' }).fill('25');
  await dialog.getByRole('button', { name: 'Enter amounts instead' }).click();
  await expect(dialog.getByLabel('First fund each buy')).toHaveValue(/^150/);
  await expect(dialog.getByLabel('Second fund each buy')).toHaveValue(/^50/);
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.stat').filter({ hasText: 'Planned for October' })).toContainText(/200[.,]00/);
});
