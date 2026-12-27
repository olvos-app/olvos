// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Two saved planning scenarios side by side: the same answers as loading each, only what differs, and nothing written.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { amounts } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

const sample = (name: string, values: Record<string, number>, currency = 'EUR') => ({
  id: name.toLowerCase().replaceAll(' ', '-'),
  name,
  values,
  currency,
  savedAt: '2026-10-01T10:00:00.000Z',
});
const LATE = sample('Synthetic late', { age: 40, retireAge: 66, monthly: 400, spend: 1500 });
const EARLY = sample('Synthetic early', { age: 40, retireAge: 58, monthly: 1000, spend: 1500 });
const SMALL = sample('Synthetic small', { age: 40, retireAge: 62, monthly: 700, spend: 1200 });
const DOLLARS = sample('Synthetic dollars', { age: 40, spend: 1500 }, 'USD');

async function open(page: Page, scenarios: object[], params = '') {
  await loadWorkspace(page);
  await page.route(
    url => url.pathname === '/api/planning/scenarios',
    route => route.fulfill({ json: { scenarios } }),
  );
  await page.goto(`/#/planning/compare${params}`);
}
const card = (page: Page, side: 'First' | 'Second') =>
  page.locator('.scenario-card').filter({ has: page.getByRole('combobox', { name: `${side} scenario` }) });
const pick = async (page: Page, side: 'First' | 'Second', name: string) => {
  await page.getByRole('combobox', { name: `${side} scenario` }).click();
  await page.getByRole('option', { name }).click();
};

test('two scenarios give the answers each gives when loaded, and list only what differs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const writes: string[] = [];
  page.on('request', request => {
    // Reads can be posts too: a write goes to a save or a removal, or carries numbers.
    const path = new URL(request.url()).pathname;
    if (
      /scenarios\/(save|remove)$/.test(path) ||
      (/planning\/profile$/.test(path) && request.postData()?.includes('values'))
    ) {
      writes.push(path);
    }
  });
  await open(page, [LATE, EARLY, SMALL]);
  const first = card(page, 'First');
  await expect(first.locator('.scenario-lead')).toHaveText(/^\d+% chance it lasts$/);
  await expect(card(page, 'Second').locator('.scenario-lead')).toHaveText(/^\d+% chance it lasts$/);
  const differs = page.locator('.scenario-differs tbody tr');
  await expect(differs.locator('th')).toHaveText(['Retire at', 'Saved each month']);
  await expect(differs.first().locator('td')).toHaveText(['66', '58']);
  await expect(page.locator('.plot-legend')).toContainText('Synthetic early');
  expect(await fitsWidth(page)).toBeTruthy();

  // Picking the other side's scenario swaps the two, and the address keeps the choice.
  const chance = (await first.locator('.scenario-lead').textContent())!;
  const kept = (await first.locator('.scenario-figures dd').first().textContent())!;
  await pick(page, 'First', 'Synthetic early');
  await expect(card(page, 'Second').locator('.scenario-lead')).toHaveText(chance);
  await expect(card(page, 'Second').getByRole('combobox')).toHaveText(/Synthetic late/);
  await page.reload();
  await expect(card(page, 'Second').locator('.scenario-lead')).toHaveText(chance);
  expect(writes).toEqual([]);

  // The same numbers put in use on the Retirement tool give the same answer.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/planning/retirement');
  await page.getByRole('button', { name: 'Scenarios', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Planning scenarios' });
  await dialog
    .getByRole('listitem')
    .filter({ hasText: 'Synthetic late' })
    .getByRole('button', { name: 'Use', exact: true })
    .click();
  const answer = page.locator('.stats.answer');
  await expect(answer).toContainText(chance.replace(/%.*/, '%'));
  await expect(answer).toContainText(kept);
});

test('scenarios typed in another currency are not compared, and say why', async ({ page }) => {
  await open(page, [LATE, DOLLARS]);
  await expect(page.getByText('Synthetic dollars can’t be compared in EUR')).toBeVisible();
  await expect(page.locator('.scenario-lead')).toHaveCount(0);
  await expect(page.locator('.scenario-differs')).toHaveCount(0);
});

test('choosing by keyboard keeps focus on the picker, and a partner in one plan is a difference', async ({ page }) => {
  await open(page, [
    LATE,
    { ...LATE, id: 'couple', name: 'Synthetic couple', values: { ...LATE.values, couple: 1 } },
    DOLLARS,
  ]);
  await expect(page.locator('.scenario-differs tbody th')).toHaveText([
    'Plan as a couple',
    'Partner’s age',
    'Partner’s retirement age',
    'Partner saves each month',
    'Partner’s monthly pension or other income',
  ]);
  const second = page.getByRole('combobox', { name: 'Second scenario' });
  await second.focus();
  await page.keyboard.press('Enter');
  const dollars = page.getByRole('option', { name: 'Synthetic dollars' });
  await dollars.focus();
  await dollars.press('Enter');
  await expect(page.getByText('can’t be compared in EUR')).toBeVisible();
  await expect(second).toBeFocused();
});

test('one scenario, a removed one and a failed read each say what to do', async ({ page }) => {
  await open(page, [LATE]);
  await expect(page.getByText('Save two scenarios to compare them')).toBeVisible();
  await page.getByRole('button', { name: 'Go to Planning' }).click();
  await expect(page).toHaveURL(/planning\/retirement/);

  await page.unrouteAll();
  await open(page, [LATE, EARLY], '?a=removed&b=synthetic-late');
  await expect(page.getByText('That scenario is no longer saved, so another is shown.')).toBeVisible();
  await expect(card(page, 'First').getByRole('combobox')).toHaveText(/Synthetic early/);

  await page.unrouteAll();
  let failing = true;
  await page.route(
    url => url.pathname === '/api/planning/scenarios',
    route =>
      failing
        ? route.fulfill({ status: 500, json: { error: 'Failed' } })
        : route.fulfill({ json: { scenarios: [LATE, EARLY] } }),
  );
  await page.reload();
  const again = page.getByRole('button', { name: /try again/i });
  await expect(again).toBeVisible();
  failing = false;
  await again.click();
  await expect(card(page, 'First').locator('.scenario-lead')).toHaveText(/chance it lasts/);
});

test('a scenario without spending stays unknown, never a chance of 100%', async ({ page }) => {
  await open(page, [LATE, sample('Synthetic blank', { age: 40, spend: 0 })]);
  await expect(card(page, 'Second').locator('.scenario-lead')).toHaveText('Not known yet');
  await expect(card(page, 'Second')).toContainText('Needs your monthly spending in retirement.');
  await expect(page.locator('.scenario-detail .card').first()).not.toContainText('Synthetic blank');
});

test('hidden amounts stay hidden in the comparison', async ({ page }) => {
  await open(page, [LATE, SMALL]);
  await expect(card(page, 'First').locator('.scenario-lead')).toBeVisible();
  await amounts(page, 'Hide');
  for (const figure of await page.locator('.scenario-figures dd').all()) await expect(figure).not.toContainText(/\d/);
  await expect(
    page.locator('.scenario-differs tr').filter({ hasText: 'Saved each month' }).locator('td').first(),
  ).not.toContainText(/\d/);
});
