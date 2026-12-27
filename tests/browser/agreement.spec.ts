// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The household agreement: proposing terms, accepting someone else's proposal, and this month's figures from joint
// accounts. The test server has no household (sign-in is off), so its answers are stood in for here; the server's side
// is covered in tests/server/access/agreement.test.mjs.
import { expect, type Page, test } from './clock';
import { fitsWidth } from './setup';

const people = [
  { id: 'admin', name: null },
  { id: 'sam', name: 'Sam' },
];
const figures = {
  month: '2026-10',
  currency: 'EUR',
  spent: null,
  yourPart: null,
  youPaid: null,
  share: 50,
  reserve: null,
};
const blank = {
  available: true,
  me: 'admin',
  people,
  shared: { categories: [], split: 'equal', parts: {} },
  reserve: null,
  reviews: {},
  agreedAt: null,
  proposal: null,
  partsFit: true,
  jointAccounts: [{ id: 'joint', name: 'Joint everyday', currency: 'EUR' }],
  figures,
};
const signedIn = (page: Page, me: 'admin' | 'sam') =>
  page.route('**/api/auth/status', route =>
    route.fulfill({
      json: {
        enabled: true,
        apiLevel: 1,
        twoFactor: false,
        password: true,
        oidc: null,
        signedIn: true,
        step: null,
        person:
          me === 'admin' ? { id: 'admin', role: 'admin', name: null } : { id: 'sam', role: 'member', name: 'Sam' },
      },
    }),
  );

for (const [width, colorScheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`an agreement is proposed with parts, a reserve and who reviews what, at ${width} in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await signedIn(page, 'admin');
    let sent: Record<string, unknown> | null = null;
    await page.route('**/api/agreement', route => route.fulfill({ json: blank }));
    await page.route('**/api/agreement/propose', route => {
      sent = route.request().postDataJSON();
      const { currency: _c, ...terms } = sent as Record<string, unknown>;
      return route.fulfill({
        json: { ...blank, proposal: { by: 'admin', at: Date.UTC(2026, 9, 20), terms, accepted: ['admin'] } },
      });
    });
    await page.goto('/#/settings/agreement');
    const card = page.locator('section.agreement');
    await expect(card.getByRole('heading', { name: 'Household agreement' })).toBeVisible();
    await expect(card.getByText('Nothing agreed yet.')).toBeVisible();
    await card.getByRole('button', { name: 'Propose an agreement' }).click();
    await card.getByLabel('Groceries').check();
    await card.getByLabel('Housing').check();
    await card.getByLabel('By parts').check();
    await expect(card.getByText('Shared categories (2 chosen)')).toBeVisible();
    await card.getByLabel('You, %').fill('60');
    await card.getByLabel('Sam, %').fill('30');
    await expect(
      card.getByRole('status').filter({ hasText: 'Parts add up to 90%: they need to make 100%' }),
    ).toBeVisible();
    await card.getByLabel('Sam, %').fill('40');
    await expect(card.getByRole('status').filter({ hasText: 'Parts add up to 100%' })).toBeVisible();
    for (const title of ['Shared spending', 'Reserve', 'Who reviews what']) {
      await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    await card.getByLabel('Keep a reserve together').check();
    await card.getByLabel('Reserve', { exact: true }).fill('1500');
    await card.getByLabel('Joint everyday').check();
    await card.getByRole('combobox', { name: /Who reviews payments to sort/ }).click();
    await page.getByRole('option', { name: 'Sam' }).click();
    await expect(card.getByText(/Reviewing is a role, not access/)).toBeVisible();
    expect(await fitsWidth(page)).toBe(true);
    await card.getByRole('button', { name: 'Propose', exact: true }).click();
    await expect
      .poll(() => sent)
      .toEqual({
        currency: 'EUR',
        shared: { categories: ['Groceries', 'Housing'], split: 'custom', parts: { admin: 60, sam: 40 } },
        reserve: { amount: '1500', currency: 'EUR', accountIds: ['joint'] },
        reviews: { transactions: 'sam' },
      });
    const proposal = card.getByRole('region', { name: 'A proposed change' });
    await expect(proposal).toContainText('Shared: Groceries and Housing, split You 60% and Sam 40%.');
    await expect(proposal).toContainText('Sam reviews payments to sort and check.');
    await expect(proposal).toContainText('Waiting for Sam to accept.');
  });
}

test('a member accepts a proposal, and sees what they paid from joint accounts against their part', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await signedIn(page, 'sam');
  const terms = {
    shared: { categories: ['Groceries'], split: 'equal', parts: {} },
    reserve: { amount: '1000.00', currency: 'EUR', accountIds: ['joint'] },
    reviews: { plans: 'admin' },
  };
  const at = Date.UTC(2026, 9, 18);
  let answered: unknown = null;
  await page.route('**/api/agreement', route =>
    route.fulfill({ json: { ...blank, me: 'sam', proposal: { by: 'admin', at, terms, accepted: ['admin'] } } }),
  );
  await page.route('**/api/agreement/answer', route => {
    answered = route.request().postDataJSON();
    return route.fulfill({
      json: {
        ...blank,
        me: 'sam',
        ...terms,
        agreedAt: at,
        figures: {
          ...figures,
          spent: '90.00',
          yourPart: '45.00',
          youPaid: '60.00',
          reserve: { target: '1000.00', currency: 'EUR', held: '400.00' },
        },
      },
    });
  });
  await page.goto('/#/settings/agreement');
  const card = page.locator('section.agreement');
  const proposal = card.getByRole('region', { name: 'A proposed change' });
  await expect(proposal).toContainText('The admin proposed this');
  await expect(proposal).toContainText('The admin reviews plans and bills.');
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect.poll(() => answered).toEqual({ accept: true, at, currency: 'EUR' });
  await expect(card.getByText('Shared: Groceries, split equally.')).toBeVisible();
  await expect(card.getByText(/You paid €15\.00 more than your part\./)).toBeVisible();
  await expect(card.getByText('€400.00 of €1,000.00')).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});
