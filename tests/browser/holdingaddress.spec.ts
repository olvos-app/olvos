// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Correcting a holding's ISIN gives it another key: its page, address, note and target all stay with it.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { choose, openHolding } from './controls';

const CORRECTED = 'US0378331005';
const keyInAddress = (page: Page) => new URL(page.url().replace('/#/', '/')).searchParams.get('key') ?? '';
const heading = (page: Page) => page.getByRole('heading', { name: /Apple/ }).first();
const gone = (page: Page) => page.getByText('This holding isn’t in your portfolio any more');

/** Sets the ISIN to use on the open holding page, then closes the editor. */
async function chooseIsin(page: Page, name: 'Correct it' | 'Mark as unknown' | 'Use the source’s ISIN') {
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for AAPL', exact: true });
  await dialog.getByRole('combobox', { name: 'ISIN to use', exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
  if (name === 'Correct it') await dialog.getByLabel('Corrected ISIN').fill(CORRECTED);
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer factsheet');
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Facts updated');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  const { entries } = await (await page.request.get('/api/instruments')).json();
  for (const key of Object.keys(entries)) {
    const { revision } = await (await page.request.get('/api/instruments')).json();
    await page.request.post('/api/instruments/save', {
      data: { keys: [key], facts: null, expectedRevision: revision },
    });
  }
});

test('a corrected ISIN keeps the page, and its address follows for a reload, Back and a shared link', async ({
  page,
  context,
}) => {
  await openHolding(page, 'AAPL');
  const source = keyInAddress(page);
  await page.goto(`${page.url()}&range=5y`);
  await expect(heading(page)).toBeVisible();
  await chooseIsin(page, 'Correct it');
  await expect.poll(() => keyInAddress(page)).toContain(CORRECTED);
  expect(page.url()).toContain('range=5y');
  await expect(heading(page)).toBeVisible();
  await page.reload();
  await expect(heading(page)).toBeVisible();
  await expect(gone(page)).toHaveCount(0);

  // A link shared before the correction still opens the holding, under its new address.
  const other = await context.newPage();
  await other.goto(`/#/investments/holding?${new URLSearchParams({ key: source })}`);
  await expect(heading(other)).toBeVisible();
  await expect.poll(() => keyInAddress(other)).toContain(CORRECTED);
  await other.close();

  // Set back to unknown and to the source from the corrected address: the page stays, and the address follows.
  await chooseIsin(page, 'Mark as unknown');
  await expect.poll(() => keyInAddress(page)).not.toContain(CORRECTED);
  await expect(heading(page)).toBeVisible();
  await chooseIsin(page, 'Correct it');
  await expect.poll(() => keyInAddress(page)).toContain(CORRECTED);
  await chooseIsin(page, 'Use the source’s ISIN');
  await expect.poll(() => keyInAddress(page)).toBe(source);
  await expect(heading(page)).toBeVisible();

  // Every change replaced the address: Back passes the page as opened first (without a range), then the list.
  await page.goBack();
  await expect.poll(() => page.url()).not.toContain('range=5y');
  await page.goBack();
  await expect(page).toHaveURL(/#\/investments$/);
});

test('a note and a target stay with a holding whose ISIN is corrected, and come back with it', async ({ page }) => {
  await openHolding(page, 'AAPL');
  const source = keyInAddress(page);
  await page.request.post('/api/holdings/notes/save', {
    data: { kind: 'holding', key: source, note: 'Synthetic reason to hold', tags: ['core'], symbol: 'AAPL' },
  });
  await page.request.post('/api/allocation/save', { data: { dimension: 'holding', targets: { [source]: 100 } } });
  const targets = async () =>
    Object.keys((await (await page.request.get('/api/allocation?dimension=holding')).json()).targets);
  const note = page.getByRole('textbox', { name: 'Note', exact: true });
  try {
    await chooseIsin(page, 'Correct it');
    await expect.poll(() => keyInAddress(page)).toContain(CORRECTED);
    await choose(page, 'Holding sections', 'Your notes');
    await expect(note).toHaveValue('Synthetic reason to hold');
    expect(await targets()).toEqual([keyInAddress(page)]);
    await chooseIsin(page, 'Use the source’s ISIN');
    await expect.poll(() => keyInAddress(page)).toBe(source);
    await choose(page, 'Holding sections', 'Your notes');
    await expect(note).toHaveValue('Synthetic reason to hold');
    expect(await targets()).toEqual([source]);
  } finally {
    const saved = await (await page.request.get('/api/holdings/notes')).json();
    for (const key of Object.keys(saved.holdings)) {
      await page.request.post('/api/holdings/notes/save', { data: { kind: 'holding', key, note: '', tags: [] } });
    }
    await page.request.post('/api/allocation/save', { data: { dimension: 'holding', targets: {} } });
  }
});
