// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Overview's next step: the one thing to do, what couldn't be checked, a bill due soon, or that nothing needs you.
import type { Page } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

const question = (key: string, params = {}, more = {}) => ({
  id: `${key}:1`,
  group: 'transactions',
  key,
  params,
  figures: [],
  route: '#/cash-flow?review=sort',
  wait: false,
  ...more,
});
const waiting = question('new', { count: 4 }, { wait: true });
const rates = question('fx.missing', { count: 1 }, { group: 'data', route: '#/assets' });

async function open(page: Page, items: object[], unknown: object[] = []) {
  await loadWorkspace(page);
  const count = items.filter(item => !(item as { wait: boolean }).wait).length;
  await page.route(
    url => url.pathname === '/api/inbox',
    route => route.fulfill({ json: { count, items, hidden: 0, unknown } }),
  );
  await page.goto('/#/overview');
  return page.getByRole('region', { name: 'Next step' });
}
const bills = (page: Page, items: object[]) =>
  page.route(
    url => url.pathname === '/api/recurring',
    async route => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, upcoming: { ...answer.upcoming, items } } });
    },
  );
const bill = (date: string, late = false) => ({
  id: 'rent',
  name: 'Rent',
  date,
  late,
  value: 850,
  amount: '850.00',
  currency: 'EUR',
});

test('the next step is the first open question, with the rest one press away in the inbox', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const next = await open(page, [question('uncategorized', { count: 3 }), waiting]);
  await expect(next).toContainText('3 transactions without a category');
  const more = next.getByRole('button', { name: '1 more' });
  await more.click();
  await expect(page.getByRole('dialog', { name: 'Inbox' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await next.getByRole('button', { name: 'Review' }).click();
  await expect(page).toHaveURL(/cash-flow\?review=sort/);
});

test('a question about what the figures rest on comes before the others', async ({ page }) => {
  const next = await open(page, [question('uncategorized', { count: 3 }), rates]);
  await expect(page.locator('.next-step.tone-warn')).toBeVisible();
  await expect(next).not.toContainText('without a category');
});

test('an account to look at takes the next step’s place, and is not said again below', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // One hand-kept account whose value is a year old.
  const workspace = demoWorkspace();
  const accounts = workspace.accounts.map((account: { id: string }) =>
    account.id === 'home' ? { ...account, source: undefined, asOf: '2025-09-01' } : account,
  );
  await loadWorkspace(page, { ...workspace, demo: false, accounts });
  await page.route(
    url => url.pathname === '/api/inbox',
    route =>
      route.fulfill({
        json: {
          count: 1,
          items: [question('sources.saved', { count: 1 }, { group: 'data', route: '#/sources' })],
          hidden: 0,
          unknown: [],
        },
      }),
  );
  await page.goto('/#/overview');
  const notice = page.locator('.attention-area');
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText('days old');
  await expect(page.locator('.hero-top .attention-area')).toBeVisible();
  await expect(page.locator('.next-step')).toHaveCount(0);
});

test('what could not be checked is never told as all clear', async ({ page }) => {
  await bills(page, []);
  const next = await open(page, [], [{ key: 'rates' }]);
  await expect(next).toContainText('Some things can’t be checked');
  await expect(next).not.toContainText('Nothing needs you');
  await next.getByRole('button', { name: 'See which' }).click();
  await expect(page.getByRole('dialog', { name: 'Inbox' })).toContainText('Exchange rates are unavailable');
});

test('an inbox that can’t be read says so, and trying again brings the answer', async ({ page }) => {
  await bills(page, []);
  let failing = true;
  await page.route(
    url => url.pathname === '/api/inbox',
    route =>
      failing
        ? route.fulfill({ status: 500, json: { error: 'Failed' } })
        : route.fulfill({ json: { count: 0, items: [], hidden: 0, unknown: [] } }),
  );
  await page.goto('/#/overview');
  const next = page.getByRole('region', { name: 'Next step' });
  await expect(next).toContainText('Olvos couldn’t check what needs you');
  failing = false;
  await next.getByRole('button', { name: 'Try again' }).click();
  await expect(next).toContainText('Nothing needs you');
  await expect(next).toContainText('Every check ran and nothing is open.');
});

test('with nothing open, a bill due within the week is next; a later one is not', async ({ page }) => {
  await bills(page, [bill('2026-10-26')]);
  const next = await open(page, [waiting]);
  await expect(next).toContainText('Rent is due Oct 26');
  await expect(next).toContainText('€850.00');

  await page.unroute(url => url.pathname === '/api/recurring');
  await bills(page, [bill('2026-11-02')]);
  await page.reload();
  await expect(next).toContainText('Nothing needs you');
  await expect(next).toContainText('1 thing can wait');

  await page.unroute(url => url.pathname === '/api/recurring');
  await bills(page, [bill('2026-10-18', true)]);
  await page.reload();
  await expect(next).toContainText('Rent was due Oct 18');
});

test('bills that can’t be read are never told as nothing to do', async ({ page }) => {
  await page.route(
    url => url.pathname === '/api/recurring',
    route => route.fulfill({ status: 500, json: { error: 'Failed' } }),
  );
  const next = await open(page, []);
  await expect(next).toContainText('Olvos couldn’t check your bills');
  await expect(next).not.toContainText('Nothing needs you');
});

test('an account warning takes the place of nothing to do, and hidden accounts raise none', async ({ page }) => {
  await bills(page, []);
  await open(page, []);
  await expect(page.locator('.next-step')).toContainText('Nothing needs you');
  const workspace = demoWorkspace();
  const old = (extra: object) => ({
    ...workspace,
    demo: false,
    accounts: workspace.accounts.map((account: { id: string }) =>
      account.id === 'home' ? { ...account, source: undefined, asOf: '2025-09-01', ...extra } : account,
    ),
  });
  const put = async (data: object) => await loadWorkspace(page, data);
  await put(old({}));
  await page.reload();
  await expect(page.locator('.hero-top .attention-area')).toContainText('days old');
  await expect(page.getByText('Nothing needs you')).toHaveCount(0);
  await put(old({ status: 'hidden' }));
  await page.reload();
  await expect(page.locator('.next-step')).toContainText('Nothing needs you');
  await expect(page.locator('.attention-area')).toHaveCount(0);
});

test('budgets and goals not set up share one line; a layout of your own keeps its cards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route(
    url => ['/api/goals', '/api/budgets'].includes(url.pathname),
    async route => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, items: [], goals: [] } });
    },
  );
  await open(page, []);
  await expect(page.locator('.setup-line')).toContainText('Budgets and goals aren’t set up yet');
  await expect(page.locator('[data-widget="budgets"]')).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.setItem('olvos-overview-layout-v4', JSON.stringify([{ i: 'budgets', x: 0, y: 0, w: 6, h: 10 }]));
    localStorage.setItem('olvos-overview-preset', 'custom');
  });
  await page.goto('/#/settings/appearance');
  await page.evaluate(() => localStorage.setItem('olvos-detail', 'advanced'));
  await page.goto('/#/overview');
  // The saved arrangement is read as the page loads.
  await page.reload();
  await expect(page.locator('[data-widget="budgets"]')).toBeVisible();
  await expect(page.locator('.setup-line')).toHaveCount(0);
});
