// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a page says while it reads, after a read failed, while a list is searched and when an answer comes in late: never
// another question's answer, and never a figure worked out from part of the data.
import type { Page } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('an unknown holding is only "gone" once the holdings were read', async ({ page }) => {
  await loadWorkspace(page);
  let answer = () => {};
  let held = new Promise<void>(resolve => (answer = resolve));
  let fail = true;
  await page.route('**/api/insights', async route => {
    await held;
    if (fail) await route.fulfill({ status: 500, json: { error: 'Failed.' } });
    else await route.fallback();
  });
  await page.goto('/#/investments/holding?key=missing');
  await expect(page.locator('main [aria-busy="true"]').first()).toBeVisible();
  await expect(page.getByText('This holding isn’t in your portfolio any more')).toHaveCount(0);
  answer();
  const retry = page.locator('main .request-error').getByRole('button');
  await expect(retry).toBeVisible();
  await expect(page.getByText('This holding isn’t in your portfolio any more')).toHaveCount(0);
  fail = false;
  held = Promise.resolve();
  await retry.click();
  await expect(page.getByText('This holding isn’t in your portfolio any more')).toBeVisible();
});

test('searching the accounts keeps a home’s equity worked out from every loan on it', async ({ page }) => {
  const workspace = demoWorkspace();
  const loan = workspace.accounts.find(account => account.id === 'loan')!;
  const terms = {
    annualRate: 4,
    originalPrincipal: '150000.00',
    startDate: '2020-01-31',
    termMonths: 360,
    frequency: 'monthly',
    linkedAssetId: 'home',
  };
  Object.assign(loan, { loan: terms });
  const second = { ...loan, id: 'loan-2', name: 'Renovation loan', amount: '10000.00' };
  await loadWorkspace(page, { ...workspace, accounts: [...workspace.accounts, second] });
  await page.goto('/#/assets');
  const equity = async () =>
    /Equity: [^,]*[\d.,\s\u00a0\u202f]+/.exec(
      (await page.getByRole('button', { name: /^Apartment\b/ }).textContent()) ?? '',
    )?.[0];
  await expect(page.getByRole('button', { name: /^Apartment\b/ })).toContainText('Equity:');
  const before = await equity();
  const search = page.getByRole('searchbox', { name: 'Search accounts' });
  await search.fill('Apartment');
  await expect(page.getByRole('button', { name: /^Renovation loan\b/ })).toHaveCount(0);
  expect(await equity()).toBe(before);
});

/** The assistant's panel, with the stand-in model that answers word by word. */
async function openAssistant(page: Page) {
  await loadWorkspace(page);
  const configured = await page.request.post('/api/assistant/configure', {
    data: { id: 'ollama', model: 'llama3.2', active: true },
  });
  expect(configured.ok()).toBeTruthy();
  await page.goto('/#/assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel).toBeVisible();
  return panel;
}

test('an answer that arrives after New conversation stays with the question it was asked in', async ({ page }) => {
  test.setTimeout(60_000);
  const panel = await openAssistant(page);
  let arrive = () => {};
  const late = new Promise<void>(resolve => (arrive = resolve));
  await page.route('**/api/assistant/ask', async route => {
    if (/net worth/.test(route.request().postData() ?? '')) await late;
    await route.fallback();
  });
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  const ask = panel.getByRole('button', { name: 'Ask', exact: true });
  await box.fill('What is my net worth?');
  await ask.click();
  await expect(panel.locator('.assistant-message.user')).toHaveCount(1);
  await panel.getByRole('button', { name: 'New conversation', exact: true }).first().click();
  await expect(panel.locator('.assistant-message')).toHaveCount(0);
  await box.fill('Which account grew the most?');
  await ask.click();
  const own = panel.locator('.assistant-message.user p');
  await expect(own).toHaveText('Which account grew the most?');
  await expect(panel.locator('.assistant-message.assistant:not(.writing)')).toHaveCount(1, { timeout: 15_000 });
  // The first answer comes in now: it is kept with its question, and this conversation stays as it is.
  arrive();
  const threads = async () =>
    (await (await page.request.post('/api/assistant/threads', { data: {} })).json()) as { title: string }[];
  await expect.poll(async () => JSON.stringify(await threads()), { timeout: 30_000 }).toContain('net worth');
  await page.waitForTimeout(500);
  await expect(own).toHaveText('Which account grew the most?');
  await expect(panel.locator('.assistant-message.assistant')).toHaveCount(1);
});

test('the cash flow card says a missing rate, a read under way and a failed one', async ({ page }) => {
  await loadWorkspace(page);
  let mode: 'partial' | 'held' | 'failed' = 'partial';
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route(
    url => url.pathname === '/api/cashflow',
    async route => {
      if (mode === 'held') await held;
      if (mode !== 'partial') return route.fulfill({ status: 500, json: { error: 'Failed' } });
      await route.fulfill({ json: { ...(await (await route.fetch()).json()), unconverted: 3 } });
    },
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const add = page
    .getByRole('toolbar', { name: 'Customise overview' })
    .getByRole('button', { name: 'Cash flow', exact: true });
  if (await add.count()) await add.click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const card = page.locator('[data-widget="cashflow"]');
  await expect(card).toContainText('3 payments without a rate left out');
  await expect(card.locator('.flow-bar i')).toHaveCount(0);
  const kept = card.locator('.flow-legend');
  await expect(kept).toContainText('Unknown');
  mode = 'held';
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(kept).not.toContainText(/\d/);
  mode = 'failed';
  release();
  await expect(card.getByRole('button', { name: 'Try again' })).toBeVisible();
});

for (const width of [1280, 390]) {
  test(`a portfolio without a known value is a dash, and the ring’s total names it, at ${width} px`, async ({
    page,
  }) => {
    const portfolio = (name: string, value: string | null) => ({
      name,
      copied: name !== 'Direct',
      positions: 1,
      value,
      invested: '100.00',
      pnl: value === null ? null : '20.00',
      cash: '0.00',
    });
    await page.route('**/api/insights', async route => {
      const data = await (await route.fetch()).json();
      const [first] = Object.values(data.accounts) as { portfolios: unknown[] }[];
      first.portfolios = [portfolio('Direct', '120.00'), portfolio('Trader A', '80.00'), portfolio('Trader B', null)];
      await route.fulfill({ json: data });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/investments');
    await chooseView(page, 'Everything');
    const row = page.locator('.portfolios-table tbody tr').filter({ hasText: 'Trader B' });
    await expect(row.locator('td').nth(1)).toHaveText('—');
    await expect(row.locator('td').nth(2)).toHaveText('—');
    expect(await fitsWidth(page)).toBeTruthy();
    await chooseView(page, 'Holdings');
    const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'By portfolio' }) });
    await expect(card.getByRole('note')).toHaveText(/^Left out of the total, value not known: Trader B, [^,]+\.$/);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}
