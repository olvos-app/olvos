// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Planning answers drawn: what is left of a debt year by year, and the choices as two lines over the years.
import { expect, test } from './clock';
import { chartStyle, clearTyped, openInputs } from './controls';

test('debt: what is left year by year, as it is and with the extra; one line without an extra', async ({ page }) => {
  await page.goto('/#/planning/loan');
  await openInputs(page);
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'What is left, year by year' }) });
  await expect(card).toContainText('The extra €100 a month clears it 10 years 9 months sooner.');
  await expect(card.getByRole('img', { name: 'What is left, year by year' })).toBeVisible();
  await expect(card).toContainText('With €100 extra');
  await chartStyle(card, 'Table');
  await expect(card.getByRole('row', { name: /^Now/ })).toContainText('€97.3K');
  await expect(card.getByRole('row').last()).toContainText('Year 34');
  await page.getByRole('textbox', { name: /^Extra each month/ }).fill('0');
  await expect(card).toContainText('The amount still owed at the end of each year, at this payment.');
  await expect(card.getByRole('columnheader', { name: 'Still owed' })).toBeVisible();
  await expect(card.getByRole('columnheader', { name: 'As it is' })).toHaveCount(0);
  // A payment below the interest that only the extra rescues: the one line says it includes the extra.
  await page.getByRole('textbox', { name: /^Monthly payment/ }).fill('300');
  await page.getByRole('textbox', { name: /^Extra each month/ }).fill('300');
  await expect(card).toContainText('with the extra €300 a month. At the payment alone it would never go down.');
  await expect(card.getByRole('columnheader', { name: 'With €300 extra' })).toBeVisible();
  await page.getByRole('textbox', { name: /^Extra each month/ }).fill('0');
  await expect(card).toHaveCount(0);
  await clearTyped(page);
  await expect(card).toBeVisible();
});

test('choices: rent or buy, fees and a habit each draw their two lines over the years', async ({ page }) => {
  await page.goto('/#/planning/choices');
  await openInputs(page);
  const quick = (title: string) => page.locator('section', { has: page.getByRole('heading', { name: title }) });
  await expect(
    quick('Rent or buy?').getByRole('img', { name: 'Where each choice leaves you, year by year' }),
  ).toBeVisible();
  await expect(quick('Rent or buy?')).toContainText('Renting and investing');
  await expect(
    quick('What do fees really cost?').getByRole('img', { name: 'Your plan with and without the fee, year by year' }),
  ).toBeVisible();
  await expect(quick('What do fees really cost?')).toContainText('With a 1% fee');
  await expect(
    quick('What’s a habit worth?').getByRole('img', {
      name: 'The habit invested against the money spent, year by year',
    }),
  ).toBeVisible();
  await page.getByRole('textbox', { name: /^Staying for/ }).fill('30');
  await expect(quick('Rent or buy?')).toContainText('Year 30');
  await page.getByRole('textbox', { name: /^Staying for/ }).fill('100');
  await expect(quick('Rent or buy?')).toContainText('Year 100');
  await page.getByRole('textbox', { name: /^Staying for/ }).fill('100000');
  await expect(quick('Rent or buy?')).toContainText('Not above 100.');
  await expect(quick('Rent or buy?')).toContainText('Year 100');
  await page.getByRole('textbox', { name: /^Staying for/ }).fill('10');
  await expect(quick('Rent or buy?')).not.toContainText('Year 100');
});

test('goal: the way there month by month, at what is added and at what the deadline needs, against the goal', async ({
  page,
}) => {
  await page.goto('/#/planning/goal');
  await openInputs(page);
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'The way there' }) });
  await expect(card.getByRole('img', { name: 'The way there' })).toBeVisible();
  for (const entry of [
    'What you add now, €420 a month',
    'What the deadline needs, €414 a month',
    'The goal',
    'Goal reached',
  ]) {
    await expect(card).toContainText(entry);
  }
  await chartStyle(card, 'Table');
  await expect(card.getByRole('row', { name: /Goal reached/ })).toHaveCount(1);
  await expect(card.getByRole('row', { name: /^Now/ })).toContainText('€15.7K');
  await page.getByRole('textbox', { name: /^Added each month/ }).fill('0');
  await page.getByRole('textbox', { name: /^Yearly interest/ }).fill('0');
  await expect(card.getByRole('row', { name: /Goal reached/ })).toHaveCount(0);
  await expect(card.getByRole('columnheader', { name: 'What you add now, €0 a month' })).toBeVisible();
  await expect(card.getByRole('columnheader', { name: /^What the deadline needs, €\d+ a month$/ })).toBeVisible();
  // A slow pace over a long horizon is drawn a point every few months, yet the month it arrives is still there:
  // 100 a month from 15,710 to 32,000 takes 163 months, which no every-other-month grid lands on.
  await page.getByRole('textbox', { name: /^Added each month/ }).fill('100');
  await expect(card.getByRole('row', { name: /Goal reached/ })).toContainText('€32K');
  await page.getByRole('textbox', { name: /^Saved so far/ }).fill('40000');
  await expect(card).toHaveCount(0);
  await clearTyped(page);
  await expect(card).toBeVisible();
});

test('rent or buy says what it rests on, its worse case, and when it is too close to call', async ({ page }) => {
  await page.goto('/#/planning/choices');
  await openInputs(page);
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Rent or buy?' }) });
  // Untouched, the example is marked and names no winner: a point less on home prices turns it round.
  await expect(card).toContainText('Example numbers');
  await expect(card.locator('.quick-answer')).toHaveText('Too close to call');
  await expect(card).toContainText('Homes 3% a year');
  await expect(card).toContainText('Investments 7% a year');
  await expect(card).toContainText('If homes grew 2% a year instead, renting would be ahead by');
  await card.getByRole('textbox', { name: /^Home price growth/ }).fill('6');
  await expect(card.locator('.quick-answer')).toHaveText('Buying comes out ahead');
  await expect(card).toContainText('If homes grew 5% a year instead, buying would be ahead by');
  // Still an example until the price and the rent are the person's own.
  await expect(card).toContainText('Example numbers');
  await card.getByRole('textbox', { name: /^Home price(?! growth)/ }).fill('250000');
  await expect(card).toContainText('Example numbers');
  await card.getByRole('textbox', { name: /^Rent a month/ }).fill('400');
  await expect(card).not.toContainText('Example numbers');
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Monthly car cost' }) })).toContainText(
    'Example numbers',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('growth says its return and the cautious case beside the end balance', async ({ page }) => {
  await page.goto('/#/planning/growth');
  await openInputs(page);
  const answer = page.locator('.stat-answer').first();
  await expect(answer).toContainText('At 7% a year:');
  await expect(answer).toContainText('At a cautious 4%:');
  // A cautious return typed at or above the base one is no worse case, so it isn't offered as one.
  await page
    .getByRole('textbox', { name: /^Yearly return/ })
    .first()
    .fill('4');
  await expect(answer).toContainText('At 4% a year:');
  await expect(answer).not.toContainText('cautious');
});
