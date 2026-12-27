// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The monthly review: look a month over, mark it reviewed with a note, and see when it changed afterwards.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Locator, type Page, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

/** Presses Tab until `target` has focus, at most `limit` times (Safari's Tab skips buttons and links without Alt). */
async function tabTo(page: Page, target: Locator, limit = 25) {
  const key = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

test('a month is reviewed with a note; a later change shows what moved; the review can be taken back', async ({
  page,
}) => {
  const sample = demoWorkspace();
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  await expect(card.getByText('September 2026')).toBeVisible();
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  const figure = (name: string) => card.locator('.review-figures div').filter({ hasText: name }).locator('dd');
  const out = (await figure('Money out').textContent()) ?? '';
  const count = Number(await figure('Transactions').textContent());
  expect(out).toMatch(/^€[\d,]+\.\d{2}$/);
  // A step by what it says: what needs a look is listed first, and checks that passed fold beneath.
  const step = (text: string) => card.locator('.review-steps > li', { hasText: text });
  await expect(step('Done: Every transaction in this month has a category')).toHaveCount(1);
  await expect(step('Done: The month has ended. Payments that arrive late still change it')).toHaveCount(1);
  // Nothing to look at: the checks that passed are one line, open to read them.
  await expect(card.getByText('All 4 checks passed', { exact: true })).toBeVisible();
  await expect(step('Done: The month has ended')).toBeHidden();
  await card.getByRole('textbox', { name: /Note/ }).fill('Synthetic note: travel was a one-off.');
  await card.getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(card.getByText('Reviewed Oct 20')).toBeVisible();
  await page.reload();
  await expect(card.getByText('Reviewed Oct 20')).toBeVisible();
  await expect(card.getByRole('textbox', { name: /Note/ })).toHaveValue('Synthetic note: travel was a one-off.');
  // A transaction added to the month afterwards, without a category.
  await loadWorkspace(page, {
    ...sample,
    transactions: [
      ...sample.transactions,
      {
        id: 'late',
        date: '2026-09-28',
        description: 'Synthetic late charge',
        amount: '60.00',
        kind: 'Expense',
        category: 'Uncategorized',
        accountId: sample.accounts[0].id,
      },
    ],
  });
  await page.reload();
  await expect(card.getByText('Changed since the review')).toBeVisible();
  const changed = card.getByRole('status');
  await expect(changed).toContainText('This month changed after you reviewed it.');
  await expect(changed).toContainText(`Money out was ${out}, now `);
  await expect(changed).toContainText(`Transactions was ${count}, now ${count + 1}`);
  await expect(step('To look at: 1 transaction in this month has no category yet')).toBeVisible();
  const sortStep = step('To look at: 1 transaction in this month has no category yet');
  await expect(sortStep.getByRole('link', { name: 'Sort transactions' })).toHaveAttribute('href', /review=sort/);
  // The data checks' own "Transactions need categories" names the same row, so it is said once, under sorting.
  await expect(step('Done: Nothing else in your data needs attention')).toHaveCount(1);
  await expect(card.getByText('Transactions need categories')).toHaveCount(0);
  await card.getByRole('button', { name: 'Review again' }).click();
  await expect(card.getByText('Reviewed Oct 20')).toBeVisible();
  await expect(card.getByRole('status')).toHaveCount(0);
  await card.getByRole('button', { name: 'Next month' }).click();
  await expect(card.getByText('October 2026')).toBeVisible();
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  await expect(step('To look at: The month is still running: its figures aren’t final')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Next month' })).toBeDisabled();
  await card.getByRole('button', { name: 'Previous month' }).click();
  await card.getByRole('button', { name: 'Take the review back' }).click();
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  await expect(figure('Transactions')).toHaveText(String(count + 1));
  await step('To look at: 1 transaction in this month has no category yet')
    .getByRole('link', { name: 'Sort transactions' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Sort uncategorised' });
  await dialog.getByRole('combobox', { name: /Category for/ }).click();
  await page.getByRole('option', { name: 'Groceries', exact: true }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(step('Done: Every transaction in this month has a category')).toHaveCount(1);
  await expect(step('Done: The data checks flag nothing that needs attention')).toHaveCount(1);
  // A hidden account's transactions aren't in the month's figures, so they aren't counted or asked about either.
  await loadWorkspace(page, {
    ...sample,
    accounts: [
      ...sample.accounts,
      { ...sample.accounts[0], id: 'tucked', name: 'Synthetic tucked away', status: 'hidden' },
    ],
    transactions: [
      ...sample.transactions,
      {
        id: 'late',
        date: '2026-09-28',
        description: 'Synthetic late charge',
        amount: '60.00',
        kind: 'Expense',
        category: 'Groceries',
        accountId: sample.accounts[0].id,
      },
      {
        id: 'unseen',
        date: '2026-09-12',
        description: 'Synthetic unseen',
        amount: '75.00',
        kind: 'Expense',
        category: 'Uncategorized',
        accountId: 'tucked',
      },
    ],
  });
  const view = await (
    await page.request.post('/api/review/month', { data: { month: '2026-09', currency: 'EUR' } })
  ).json();
  expect([view.figures.count, view.steps.uncategorized]).toEqual([count + 1, 0]);
  // An answer to a save that comes back for something the card no longer shows (another currency was chosen while
  // it was on its way) is not put on the card: what is shown now is read again, and the card never sticks loading.
  await page.route('**/api/review/month/close', async route => {
    const answer = await route.fetch();
    await route.fulfill({ json: { ...(await answer.json()), currency: 'USD' } });
  });
  await card.getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(card.getByText('Reviewed Oct 20')).toBeVisible();
  await expect(figure('Money out')).toHaveText(/^€/);
});

test('the review says why it shows last month, and only on that month', async ({ page }) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  const why = card.getByText('October 2026 isn’t over: this is the last whole month.');
  await expect(card.getByText('September 2026')).toBeVisible();
  await expect(why).toBeVisible();
  await card.getByRole('button', { name: 'Previous month' }).click();
  await expect(card.getByText('August 2026')).toBeVisible();
  await expect(why).toHaveCount(0);
});

test('the month review’s checks keep their own row: the contribution review’s layout stays in its own list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  await card.getByText('All 4 checks passed', { exact: true }).click();
  const row = card.locator('.review-steps .review-step').first();
  await expect(row).toBeVisible();
  // A wrapping row whose text takes the width it needs, never a fixed first column it is squeezed into.
  const style = await row.evaluate(element => {
    const css = getComputedStyle(element);
    return { display: css.display, columns: css.gridTemplateColumns };
  });
  expect(style).toEqual({ display: 'flex', columns: 'none' });
  const [text, whole] = await Promise.all([row.locator(':scope > span').first().boundingBox(), row.boundingBox()]);
  expect(text!.width).toBeGreaterThan(whole!.width * 0.6);
  // The contribution review still lines its states up in a column of their own.
  await page.goto('/#/planning/month');
  const step = page.locator('.contribution-review-steps .review-step').first();
  await expect(step).toBeVisible();
  expect(await step.evaluate(element => getComputedStyle(element).display)).toBe('grid');
});

for (const width of [390, 1280]) {
  test(`a finished month is set against a usual one and its budgets (${width} px)`, async ({ page }) => {
    expect(
      (await page.request.post('/api/budgets/save', { data: { currency: 'EUR', limits: { Groceries: '10' } } })).ok(),
    ).toBeTruthy();
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Review');
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
    await expect(card.getByText('September 2026')).toBeVisible();
    const plan = card.getByRole('region', { name: 'Planned and what happened' });
    await expect(plan).toBeVisible();
    await expect(plan).toContainText(/Kept -?€[\d,.]+(, usually -?€[\d,.]+)?/);
    await expect(plan).toContainText(/spent of €10\.00 budgeted/);
    await expect(plan).toContainText('Over in Groceries');
    await expect(plan.getByRole('link', { name: 'Budgets' })).toHaveAttribute('href', /section=budgets/);
    expect(await fitsWidth(page)).toBeTruthy();
    // A month still running has nothing final to compare.
    await card.getByRole('button', { name: 'Next month' }).click();
    await expect(card.getByText('October 2026')).toBeVisible();
    await expect(plan).toHaveCount(0);
  });
}

test('the investment plan line names each kind of check that occurred: ahead and unknown are not "not followed"', async ({
  page,
}) => {
  // A finished month with two plan checks: one ahead, one that couldn't be known.
  await page.route('**/api/review/month**', async route => {
    const answer = await (await route.fetch()).json();
    if (answer.plan) answer.plan.investing = { checks: 2, followed: 0, behind: 0, ahead: 1, unknown: 1 };
    await route.fulfill({ json: answer });
  });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  const plan = card.getByRole('region', { name: 'Planned and what happened' });
  await expect(plan).toContainText('Investment plan: 1 ahead and 1 unknown');
  await expect(plan).not.toContainText('followed');
});

test('the year at a glance marks reviewed months and leads to each; a category far above usual is named', async ({
  page,
  browserName,
}) => {
  const sample = demoWorkspace();
  // A large grocery month, synthetic: far above what the months before it saw.
  await loadWorkspace(page, {
    ...sample,
    transactions: [
      ...sample.transactions,
      {
        id: 'feast',
        date: '2026-09-14',
        description: 'Synthetic feast',
        amount: '4000.00',
        kind: 'Expense',
        category: 'Groceries',
        accountId: sample.accounts[0].id,
      },
    ],
  });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  await expect(card.getByText('September 2026')).toBeVisible();
  const unusual = card.locator('.review-steps > li', { hasText: 'To look at:' }).filter({ hasText: 'usual' });
  await expect(unusual).toContainText(/To look at: \d+ categor(y|ies) ran well above (its|their) usual/);
  await expect(unusual).toContainText(/Groceries: €[\d,]+\.\d{2}, usually €[\d,]+\.\d{2}/);

  const year = card.getByRole('navigation', { name: 'Months of 2026' });
  await expect(year).toContainText('0 of 10 months of 2026 reviewed');
  await expect(year.getByRole('button', { name: 'Sep 2026, not reviewed' })).toHaveAttribute('aria-current', 'true');
  await expect(year.getByRole('button', { name: 'Nov 2026, not reviewed' })).toBeDisabled();
  await card.getByRole('button', { name: 'Mark as reviewed' }).click();
  await expect(year).toContainText('1 of 10 months of 2026 reviewed');
  await expect(year.getByRole('button', { name: 'Sep 2026, reviewed' })).toBeVisible();
  await year.getByRole('button', { name: 'Jun 2026, not reviewed' }).focus();
  await page.keyboard.press('Enter');
  await expect(card.getByText('June 2026')).toBeVisible();
  await expect(year.getByRole('button', { name: 'Jun 2026, not reviewed' })).toBeFocused();
  await expect(year.getByRole('button', { name: 'Jun 2026, not reviewed' })).toHaveAttribute('aria-current', 'true');
  // The month shown is filled; the ring stays the keyboard's own, so focus and the month shown never look alike.
  const june = year.getByRole('button', { name: 'Jun 2026, not reviewed' });
  const ring = () => june.evaluate(el => getComputedStyle(el).outlineStyle);
  // Reached with the keyboard itself: a browser may leave the ring out for focus moved by a script.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(`Shift+${tab}`);
  await page.keyboard.press(tab);
  await expect(june).toBeFocused();
  expect(await ring()).not.toBe('none');
  const july = year.getByRole('button', { name: 'Jul 2026, not reviewed' });
  await july.focus();
  expect(await ring()).toBe('none');
  expect(await june.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(
    await july.evaluate(el => getComputedStyle(el).backgroundColor),
  );
  await june.focus();
  await expect(year.getByRole('button', { name: 'Sep 2026, reviewed' })).toBeVisible();
  await year.getByRole('button', { name: 'Sep 2026, reviewed' }).click();
  await card.getByRole('button', { name: 'Take the review back' }).click();
  await expect(year).toContainText('0 of 10 months of 2026 reviewed');
});

test('a month is noted and marked reviewed by keyboard alone', async ({ page }) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  const note = card.getByRole('textbox', { name: /Note/ });
  await card.getByRole('heading', { name: 'Monthly review' }).click();
  await tabTo(page, note, 40);
  await page.keyboard.type('Synthetic note typed by keyboard.');
  const mark = card.getByRole('button', { name: 'Mark as reviewed' });
  await tabTo(page, mark, 10);
  await page.keyboard.press('Enter');
  await expect(card.getByText('Reviewed Oct 20')).toBeVisible();
  // Focus stays in the review, not lost to the page.
  expect(await card.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await page.reload();
  await expect(card.getByRole('textbox', { name: /Note/ })).toHaveValue('Synthetic note typed by keyboard.');
  // Taken back by keyboard too: that button goes away, and focus lands on the main action, not the page.
  const undo = card.getByRole('button', { name: 'Take the review back' });
  await tabTo(page, undo, 80);
  await page.keyboard.press('Enter');
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Mark as reviewed' })).toBeFocused();
});

// A slow save answers once however often it is pressed; a failed one says so, keeps the note and keeps focus on the
// button; a review that can't be read says so in words.
test('the monthly review: a held save counts once, a failed save keeps the note and focus, a failed read says so', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  const note = card.getByRole('textbox', { name: /Note/ });
  await note.fill('Synthetic note kept through a failure.');
  const mark = card.getByRole('button', { name: 'Mark as reviewed' });

  // Failed: the reason is shown, the note stays as typed, and focus stays on the button to try again.
  await page.route('**/api/review/month/close', route =>
    route.fulfill({ status: 500, json: { error: 'Synthetic failure.' } }),
  );
  await mark.focus();
  await page.keyboard.press('Enter');
  await expect(card.getByText('Synthetic failure.')).toBeVisible();
  await expect(note).toHaveValue('Synthetic note kept through a failure.');
  await expect(mark).toBeFocused();
  await expect(card.getByText('Not reviewed yet')).toBeVisible();
  await page.unroute('**/api/review/month/close');

  // Held: pressing again while it is on its way sends nothing more, and it saves once.
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/review/month/close', async route => {
    sent++;
    await held;
    await route.continue();
  });
  await page.keyboard.press('Enter');
  await expect(mark).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  release();
  await expect(card.getByText('Reviewed Oct 20')).toBeVisible();
  expect(sent).toBe(1);
  await expect(card.getByRole('button', { name: /Mark as reviewed|Save note|Review again/ })).toBeFocused();
  await page.unroute('**/api/review/month/close');
  await card.getByRole('button', { name: 'Take the review back' }).click();
  await expect(card.getByText('Not reviewed yet')).toBeVisible();

  // A review that can't be read: said in words, not a blank card or a spinner forever.
  await page.route('**/api/review/month', route => route.fulfill({ status: 500, json: { error: 'Synthetic.' } }));
  await page.reload();
  await expect(card.getByText('Couldn’t load this month’s review.')).toBeVisible();
});

test('the monthly review says why it shows last month, and follows a month chosen on the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Review');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Monthly review' }) });
  // The page is on October, which isn't over: the review starts at September and says why.
  await expect(card.getByText('September 2026')).toBeVisible();
  await expect(card).toContainText('October 2026 isn’t over');
  // The page steps back to September: the review is on that month, with no reason needed.
  await page.getByRole('button', { name: 'Previous period' }).click();
  await expect(card.getByText('September 2026')).toBeVisible();
  await expect(card).not.toContainText('isn’t over');
  await page.getByRole('button', { name: 'Previous period' }).click();
  await expect(card.getByText('August 2026')).toBeVisible();
});
