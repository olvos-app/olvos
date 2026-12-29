// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Two people of a household on one browser: whoever signs in next never sees the last person's figures, on the same
// page or in another tab. A server of its own with sign-in on.

import { expect, type Page, test } from './clock';
import { addPerson, ownServer } from './ownserver';

const ADMIN = 'synthetic horse battery';
const MEMBER = 'another synthetic phrase';
let base = '';
let stop = () => {};

const account = (id: string, name: string, owners?: Record<string, number>) => ({
  id,
  name,
  kind: 'Cash',
  institution: 'Synthetic bank',
  currency: 'EUR',
  amount: '1000.00',
  fx: '1',
  asOf: '2026-10-20',
  fxDate: '2026-10-20',
  ...(owners ? { owners } : {}),
});
const row = (id: string, accountId: string, description: string) => ({
  id,
  accountId,
  date: '2026-10-05',
  description,
  amount: '10.00',
  kind: 'Expense',
  category: 'Groceries',
});

test.beforeAll(async ({ playwright }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  ({ base, stop } = own);
  const store = own.store;
  const api = await playwright.request.newContext({ baseURL: base });
  await api.post('/api/auth/login', { data: { password: ADMIN } });
  const sam = await addPerson(api, 'Sam', MEMBER);
  await api.dispose();
  store.save({
    version: 1,
    demo: false,
    accounts: [account('mine', 'Admin current'), account('sams', 'Sam current', { [sam]: 100 })],
    transactions: [row('t1', 'mine', 'ADMIN ONLY SHOP'), row('t2', 'sams', 'SAM ONLY SHOP')],
  });
});
test.afterAll(() => stop());

async function signIn(page: Page, password: string) {
  await page.locator('input[type="password"]').fill(password);
  await page.locator('input[type="password"]').press('Enter');
}
/** Signed out (and in again as someone else) without this page finding out by itself. */
async function become(page: Page, password: string | null) {
  // From the page: the cookie's age is the browser's to count, whose clock the suite doesn't shift.
  await page.evaluate(async password => {
    const send = (path: string, body: object) =>
      fetch(`/api/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    await send('logout', {});
    if (password) await send('login', { password });
  }, password);
}
const rows = (page: Page) => ({
  admin: page.getByText(/admin only shop/i).first(),
  sam: page.getByText(/sam only shop/i).first(),
});
async function open(page: Page) {
  await page.goto(`${base}/#/cash-flow`);
  await signIn(page, ADMIN);
  await expect(rows(page).admin).toBeVisible();
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

test('a read of the last person’s still under way never answers the next person on the same page', async ({ page }) => {
  // The admin's rows are read and held up on the way; everything else arrives.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let holding = false;
  await page.route('**/api/transactions', async route => {
    if (holding) return route.fallback();
    holding = true;
    const response = await route.fetch();
    await held;
    await route.fulfill({ response }).catch(() => {});
  });
  await page.goto(`${base}/#/cash-flow`);
  await signIn(page, ADMIN);
  await expect.poll(() => holding).toBe(true);
  await become(page, null);
  await page.evaluate(() => {
    (window as { sameDocument?: boolean }).sameDocument = true;
    window.dispatchEvent(new Event('olvos:signed-out'));
  });
  await signIn(page, MEMBER);
  await expect(page.locator('.shell')).toBeVisible();
  await page.waitForTimeout(400);
  release();
  await expect(rows(page).sam).toBeVisible();
  await expect(rows(page).admin).toHaveCount(0);
  // Nothing held in the page's memory either: it is another page.
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBeUndefined();
});

test('the same person signing in again keeps the page they had', async ({ page }) => {
  await open(page);
  await page.evaluate(() => ((window as { sameDocument?: boolean }).sameDocument = true));
  await become(page, ADMIN);
  await page.evaluate(() => window.dispatchEvent(new Event('olvos:signed-out')));
  await page.goto(`${base}/#/assets`);
  await expect(page.getByText('Admin current').first()).toBeVisible();
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);
});

test('signing in as someone else in another tab takes the first tab with it', async ({ page, context }) => {
  await open(page);
  const other = await context.newPage();
  await other.goto(`${base}/#/cash-flow`);
  await expect(rows(other).admin).toBeVisible();
  await become(other, null);
  await other.evaluate(() => window.dispatchEvent(new Event('olvos:signed-out')));
  await signIn(other, MEMBER);
  await expect(rows(other).sam).toBeVisible();
  // The first tab, untouched and never asked anything: it shows the person who is signed in now, or no one.
  await expect(rows(page).sam).toBeVisible();
  await expect(rows(page).admin).toHaveCount(0);
});

test('a tab nothing was told shows and saves nothing more for the last person once it asks anything', async ({
  page,
}) => {
  await open(page);
  await become(page, MEMBER);
  await page.evaluate(() => ((window as { sameDocument?: boolean }).sameDocument = true));
  // Told before the app sees the answer: it reloads on it, and a reloaded page's answers can't be read.
  const refused: string[] = [];
  await page.exposeFunction('tellRefused', (body: string) => void refused.push(body));
  await page.evaluate(() => {
    const ask = window.fetch;
    const { tellRefused } = window as unknown as { tellRefused: (body: string) => Promise<void> };
    window.fetch = async (...args) => {
      const answer = await ask(...args);
      if (answer.status === 409) await tellRefused(await answer.clone().text());
      return answer;
    };
  });
  // A page not opened yet, whose figures are read now.
  await page.evaluate(() => (window.location.hash = '#/planning'));
  await expect.poll(() => refused.length).toBeGreaterThan(0);
  expect(JSON.parse(refused[0]).data).toEqual({ reason: 'person' });
  await expect.poll(() => page.evaluate(() => 'sameDocument' in window).catch(() => true)).toBe(false);
  await page.goto('about:blank');
  await page.goto(`${base}/#/cash-flow`);
  await expect(rows(page).sam).toBeVisible();
  await expect(rows(page).admin).toHaveCount(0);
});

for (const seen of ['visibilitychange', 'pageshow'] as const) {
  test(`coming back to a tab looks who is signed in (${seen})`, async ({ page }) => {
    await open(page);
    // Asked while the admin was still signed in, and answered late: it says nothing about now.
    let release = () => {};
    const held = new Promise<void>(resolve => (release = resolve));
    let asked = 0;
    await page.route('**/api/auth/status', async route => {
      if (asked++) return route.fallback();
      const response = await route.fetch();
      await held;
      await route.fulfill({ response }).catch(() => {});
    });
    const look = () =>
      page.evaluate(
        type =>
          (type === 'pageshow' ? window : document).dispatchEvent(
            type === 'pageshow' ? new PageTransitionEvent(type, { persisted: true }) : new Event(type),
          ),
        seen,
      );
    await look();
    await expect.poll(() => asked).toBe(1);
    await page.evaluate(() => ((window as { sameDocument?: boolean }).sameDocument = true));
    await become(page, MEMBER);
    // Nothing else the page asks can tell it.
    await page.route(/\/api\/(?!auth)/, route => route.abort());
    await look();
    await expect.poll(() => page.evaluate(() => 'sameDocument' in window).catch(() => true)).toBe(false);
    release();
    await page.unroute(/\/api\/(?!auth)/);
    await page.goto('about:blank');
    await page.goto(`${base}/#/cash-flow`);
    await expect(rows(page).sam).toBeVisible();
    await expect(rows(page).admin).toHaveCount(0);
  });
}
