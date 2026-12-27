// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The first source, seen through: its figures are checked against what the person knows, one thing they explain is
// shown, and it is gone for good once answered.
import { expect, type Page, test } from './clock';
import { amounts } from './controls';
import { fitsWidth } from './setup';

const account = (id: string, name: string, amount: string, more = {}) => ({
  id,
  name,
  institution: 'Example Bank',
  kind: 'Cash',
  currency: 'EUR',
  amount,
  asOf: '2026-10-20',
  fx: '1',
  fxDate: '2026-10-20',
  ...more,
});
const row = (id: string, date: string, amount: string, kind: string) => ({
  id,
  accountId: 'everyday',
  date,
  description: kind === 'Income' ? 'SAMPLE PAY' : 'SAMPLE SHOP',
  amount,
  kind,
  category: kind === 'Income' ? 'Income' : 'Groceries',
});
async function start(page: Page, accounts: object[], transactions: object[] = []) {
  const workspace = { version: 1, demo: false, accounts, transactions };
  const saved = await page.request.post('/api/workspace/replace', { data: { confirm: 'REPLACE', workspace } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto('/#/overview');
}
const step = (page: Page) => page.getByRole('region', { name: 'Next step', exact: true });

test.beforeEach(async ({ page }) => {
  // Every other spec starts with this answered (clock.ts). Cleared once per test, so an answer survives a reload.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('first-look-cleared')) return;
    sessionStorage.setItem('first-look-cleared', '1');
    localStorage.removeItem('olvos-first-look');
  });
});

test('a first bank account: check it, see what one month explains, and open that month', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(
    page,
    [account('everyday', 'Everyday', '1250.40')],
    [row('in', '2026-08-03', '400.00', 'Income'), row('out', '2026-08-05', '150.00', 'Expense')],
  );
  await expect(step(page)).toContainText('Is this figure right?');
  await expect(step(page)).toContainText('Everyday €1,250.40, as of Oct 20.');
  expect(await fitsWidth(page)).toBeTruthy();
  await step(page).getByRole('button', { name: 'Yes, it matches' }).click();
  // August is the latest month with payments: told as that month, never as this one.
  await expect(step(page)).toContainText('You kept €250.00 in August 2026');
  await expect(step(page)).toContainText('€400.00 came in and €150.00 went out.');
  // Half way through, a reload carries on where it was.
  await page.reload();
  await expect(step(page)).toContainText('You kept €250.00 in August 2026');
  await step(page).getByRole('button', { name: 'See the payments' }).click();
  await expect(page.getByRole('heading', { name: 'Cash flow', level: 1 })).toBeVisible();
  await expect(page.getByText('SAMPLE SHOP').first()).toBeVisible();
  await page.goto('/#/overview');
  await expect(step(page)).not.toContainText('You kept');
});

test('figures that don’t match lead to the account, and the question stays', async ({ page }) => {
  await start(page, [account('everyday', 'Everyday', '1250.40')]);
  await step(page).getByRole('button', { name: 'No, look closer' }).click();
  await expect(page).toHaveURL(/#\/assets\/everyday/);
  await page.goto('/#/overview');
  await expect(step(page)).toContainText('Is this figure right?');
  await step(page).getByRole('button', { name: 'Yes, it matches' }).click();
  // Nothing has moved yet: no change is made up.
  await expect(step(page)).toContainText('From here, changes are explained');
  await step(page).getByRole('button', { name: 'Got it' }).click();
  await expect(step(page)).not.toContainText('changes are explained');
});

test('an account without a balance is asked for it, never told as a figure', async ({ page }) => {
  await start(page, [account('everyday', 'Everyday', '0', { balanceUnknown: true })]);
  await expect(step(page)).toContainText('What does Everyday hold now?');
  await expect(step(page)).not.toContainText('€0');
  await step(page).getByRole('button', { name: 'Add the balance' }).click();
  await expect(page).toHaveURL(/#\/assets\/everyday/);
  // What the button says can be done there.
  await page.getByRole('main').getByRole('button', { name: 'Update value' }).first().click();
  await expect(page.getByRole('dialog').getByRole('textbox').first()).toBeEditable();
});

const connected = (id: string, more = {}) => ({
  source: {
    providerId: 'enablebanking',
    connectionId: '11111111-1111-4111-8111-111111111111',
    externalAccountId: `synthetic-${id}`,
    asOf: '2026-10-20',
  },
  ...more,
});

for (const kind of ['Cash', 'Debt']) {
  test(`a connected ${kind} account without a balance leads to its source, not to a box to type in`, async ({
    page,
  }) => {
    await start(page, [account('everyday', 'Everyday', '0', connected('everyday', { kind, balanceUnknown: true }))]);
    await expect(step(page)).toContainText('Everyday came without a balance');
    await expect(step(page).getByRole('button', { name: 'Add the balance' })).toHaveCount(0);
    await step(page).getByRole('button', { name: 'Open Sources' }).click();
    await expect(page.getByRole('heading', { name: 'Sources', level: 1 })).toBeVisible();
  });
}

test('a connected account that doesn’t match opens where its figures are', async ({ page }) => {
  await start(page, [account('everyday', 'Everyday', '1250.40', connected('everyday'))]);
  await step(page).getByRole('button', { name: 'No, look closer' }).click();
  await expect(page).toHaveURL(/#\/cash-flow\/everyday/);
  await expect(page.getByRole('heading', { name: 'Everyday', level: 1 })).toBeVisible();
});

test('amounts of different days are told as a range, on a phone too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, [
    account('everyday', 'Everyday', '1250.40', connected('everyday')),
    account('spare', 'Spare', '80.00', connected('spare', { asOf: '2026-10-12', currency: 'USD', fx: '1.1' })),
    account('trips', 'Trips', '15.00', connected('trips')),
    account('old', 'Old', '5.00', connected('old', { asOf: '2026-09-01' })),
  ]);
  await expect(step(page)).toContainText(
    'Everyday €1,250.40, Spare $80.00, Trips €15.00, and 1 more, dated Sep 1 – Oct 20.',
  );
  await expect(step(page)).not.toContainText('as of');
  await expect(step(page).getByRole('button', { name: 'Yes, they match' })).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('hidden amounts stay hidden, and a second source ends it', async ({ page }) => {
  await start(page, [account('everyday', 'Everyday', '1250.40')]);
  await expect(step(page)).toContainText('Is this figure right?');
  await amounts(page, 'Hide');
  await expect(step(page)).not.toContainText('1,250');
  await amounts(page, 'Show');
  await start(page, [account('everyday', 'Everyday', '1250.40'), account('spare', 'Spare', '10.00')]);
  await page.reload();
  await expect(step(page)).toBeVisible();
  await expect(step(page)).not.toContainText(/right\?/);
});
