// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A card with nothing under its heading ("No positions closed") ends with its heading: no blank band below it. Fees
// with none paid keeps only its closed what-if comparison below the heading.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { chooseView } from './controls';
import { loadWorkspace } from './setup';

test('Fees and Trade journal with nothing in the period keep to their heading', async ({ page }) => {
  const data = { ...demoWorkspace(), demo: false, transactions: [] };
  await loadWorkspace(page, data);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const journal = page.locator('section.card', {
    has: page.getByRole('heading', { name: 'Trade journal', exact: true }),
  });
  await expect(journal).toContainText('No positions closed this period');
  const head = (await journal.locator('.card-head').boundingBox())!;
  // The heading block fills the card, borders aside.
  expect((await journal.boundingBox())!.height - head.height).toBeLessThan(4);
  // Fees: the heading says none were paid, and below it only the comparison, closed, with no blank band around it.
  const fees = page.locator('section.card', { has: page.getByRole('heading', { name: 'Fees', exact: true }) });
  await expect(fees).toContainText('No fees reported for this period');
  const gap = fees.locator('details.fee-gap');
  await expect(gap).toHaveJSProperty('open', false);
  const [card, top, closed] = [
    await fees.boundingBox(),
    await fees.locator('.card-head').boundingBox(),
    await gap.boundingBox(),
  ];
  expect(card!.height - top!.height - closed!.height).toBeLessThan(64);
});

test('with no investments, a phone shows Add a holding in words beside Connect a broker', async ({ page }) => {
  const data = { ...demoWorkspace(), demo: false, transactions: [], accounts: [] };
  await loadWorkspace(page, data);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/#/investments');
  const empty = page.locator('.empty').filter({ hasText: 'No investments yet' });
  await expect(empty).toContainText('Connect a broker, or add holdings by hand.');
  await expect(empty.getByRole('button', { name: 'Add a holding' })).toHaveText(/Add a holding/);
  await expect(empty.getByText('Add a holding', { exact: true })).toBeVisible();
});
