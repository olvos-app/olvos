// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investment facts and shared components, driven with real controls on an isolated synthetic workspace.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { accountAction, backFromPage, choose, chooseView, openHolding } from './controls';
import { fitsWidth } from './setup';
for (const colorScheme of ['light', 'dark'] as const) {
  test(`holding facts update exposure and undo safely on phones in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openHolding(page, 'AAPL');
    await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Facts for AAPL', exact: true });
    // The long explanation waits behind the info button, which has to work from inside the dialog.
    await expect(dialog.getByText('Source balances and transactions stay unchanged.')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'What is Saved facts?', exact: true }).click();
    await expect(page.getByText('Source balances and transactions stay unchanged.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Sector', { exact: true }).fill('Technology');
    await dialog.getByRole('combobox', { name: 'Issuer country', exact: true }).click();
    await page.getByRole('combobox', { name: /^Search issuer country$/i }).fill('United States');
    await page.getByRole('option', { name: 'United States', exact: true }).click();
    await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer factsheet');
    await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Facts updated');
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    // Closing the editor leaves the holding's page.
    await backFromPage(page);
    await chooseView(page, 'Allocation');
    const sectors = page.getByRole('region', { name: 'Sectors', exact: true });
    await expect(sectors).toContainText('Technology');
    await expect(page.getByRole('region', { name: 'Regions', exact: true })).toContainText('United States');
    await sectors.getByRole('button', { name: /Show all|What’s inside/ }).click();
    const parts = page.getByRole('dialog', { name: 'Sectors', exact: true });
    await parts.getByRole('button', { name: 'Technology', exact: true }).click();
    await expect(
      parts.getByRole('list', { name: 'Holdings in Technology' }).getByRole('button', { name: /Apple/ }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(parts).toHaveCount(0);
    expect(await fitsWidth(page)).toBeTruthy();
    await chooseView(page, 'Essentials');
    await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).click();
    await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove all my facts', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Facts updated');
    const undo = dialog.getByRole('button', { name: 'Undo', exact: true });
    await undo.click();
    await expect(undo).toHaveCount(0);
    await expect(dialog.getByLabel('Sector', { exact: true })).toHaveValue('Technology');
    await dialog.getByRole('button', { name: 'Remove all my facts', exact: true }).click();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  });
  test(`component preview supports dialogs and monthly keyboard selection in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/#/settings/components');
    await expect(page.getByRole('heading', { name: 'Interface preview', exact: true, level: 1 })).toBeVisible();
    // By keyboard: Safari doesn't focus a button on click, so there would be nothing to return to.
    await page.getByRole('button', { name: 'Open sample dialog', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Sample dialog', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Open sample dialog', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Retry sample holdings', exact: true }).click();
    await expect(page.getByText('The sample request recovered.', { exact: true })).toBeVisible();
    const months = page.getByRole('group', { name: 'Monthly values', exact: true });
    await months.getByRole('button').first().focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(months.getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(months.getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'false');
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

test('issuer CSV, charges and announced dates produce dated research without altering balances', async ({ page }) => {
  const before = await (await page.request.get('/api/workspace')).json();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /^VOO,? Vanguard S&P 500 ETF\b/ }).click();
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for VOO', exact: true });
  await dialog.getByRole('combobox', { name: 'Holding facts section', exact: true }).click();
  await page.getByRole('option', { name: 'Fund holdings & costs', exact: true }).click();
  await dialog.getByLabel('Ongoing annual charge (%)', { exact: true }).fill('0.25');
  await dialog.getByLabel('Import fund holdings CSV into this draft', { exact: true }).setInputFiles({
    name: 'synthetic-fund.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name,Weight (%),ISIN,Sector,Country\nExample shares,40,US0378331005,Technology,US'),
  });
  const importing = dialog.getByRole('region', { name: 'Fund import review', exact: true });
  await expect(importing).toContainText('1 ready to add, 0 rejected');
  await importing.getByRole('button', { name: 'Use 1 fund holdings', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Fund holding 1', exact: true })).toBeVisible();
  const country = dialog.getByRole('combobox', { name: 'Country of fund holding 1', exact: true });
  await expect(country).toHaveText('United States');
  await country.click();
  await page.getByRole('combobox', { name: /^Search country of fund holding 1$/i }).fill('Ireland');
  await page.getByRole('option', { name: 'Ireland', exact: true }).click();
  await expect(country).toHaveText('Ireland');
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer factsheet');
  await dialog.getByRole('combobox', { name: 'Holding facts section', exact: true }).click();
  await page.getByRole('option', { name: 'Dividend dates', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add announced payment', exact: true }).click();
  const future = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await dialog.getByLabel('Ex-dividend date', { exact: true }).fill(future(2));
  await dialog.getByLabel('Payment date', { exact: true }).fill(future(12));
  await dialog.getByLabel('Gross amount per share', { exact: true }).fill('1.23');
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Facts updated');
  const stored = await (await page.request.get('/api/instruments')).json();
  expect(
    Object.values(stored.entries).flatMap(e =>
      (e as { constituents: { country: string }[] }).constituents.map(c => c.country),
    ),
  ).toEqual(['IE']);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await backFromPage(page);
  await chooseView(page, 'Facts and overlap');
  await expect(page.getByRole('heading', { name: 'Ongoing fund charges', exact: true })).toBeVisible();
  // The dated fact reads as the security, its source beneath and its date apart.
  await page.getByText('Facts and dates', { exact: true }).click();
  const fact = page.locator('.research-fact').filter({ hasText: 'Synthetic issuer factsheet' });
  await expect(fact.locator('.identity-text > strong')).toHaveText('VOO');
  await expect(fact.locator('.identity-text')).toContainText('Vanguard S&P 500 ETF');
  await expect(fact.locator('> .num')).not.toBeEmpty();
  await chooseView(page, 'Income and costs');
  const income = page.locator('section', { has: page.getByRole('heading', { name: 'Dividends', exact: true }) });
  await income.getByRole('button', { name: /^Announced/ }).click();
  await expect(income.getByText(/Nothing has arrived/)).toBeVisible();
  await expect(income.getByText(/Before tax, if today’s shares qualify/)).toBeVisible();
  expect(await (await page.request.get('/api/workspace')).json()).toEqual(before);
  expect(
    await page.locator('.research-list li span').evaluateAll(els => els.every(el => el.scrollWidth <= el.clientWidth)),
  ).toBeTruthy();
  expect(await fitsWidth(page)).toBeTruthy();
  await page.getByRole('heading', { name: 'Dividends', exact: true }).scrollIntoViewIfNeeded();
  const facts = await (await page.request.get('/api/instruments')).json();
  if (Object.keys(facts.entries).length) {
    await page.request.post('/api/instruments/save', {
      data: { keys: Object.keys(facts.entries), facts: null, expectedRevision: facts.revision },
    });
  }
});

test('account edits offer undo and restore the earlier name without a reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  await accountAction(page, 'Apartment', 'Edit');
  const dialog = page.getByRole('dialog', { name: 'Apartment', exact: true });
  await dialog.getByLabel('Name', { exact: true }).fill('Updated sample home');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Updated sample home\b/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo account change', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Apartment\b/ })).toBeVisible();
});

test('deleting an account says it can be undone for five minutes, and the banner undoes it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  await accountAction(page, 'Apartment', 'Edit');
  const dialog = page.getByRole('dialog', { name: 'Apartment', exact: true });
  await dialog.getByRole('button', { name: 'Delete…', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    /^Delete “Apartment” and its transactions\? You can undo it for five minutes\./,
  );
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Apartment\b/ })).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: /./ }).filter({ hasText: 'Undo is available for five minutes' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo account change', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Apartment\b/ })).toBeVisible();
});

test('research within a source only offers holdings from that source', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments/ibkr');
  await choose(page, 'Source sections', 'Facts and overlap');
  await expect(page.getByRole('heading', { name: 'Where your money is exposed', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: /^(Or another holding|Add or check facts for)$/ }).click();
  await expect(page.getByRole('option', { name: 'Bitcoin', exact: true })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /Apple/ })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await fitsWidth(page)).toBeTruthy();
});

test('an ISIN can be corrected, be marked unknown and go back to the source, each saved', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openHolding(page, 'AAPL');
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for AAPL', exact: true });
  const choice = dialog.getByRole('combobox', { name: 'ISIN to use', exact: true });
  const pick = async (name: string) => {
    await choice.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  const savedAs = async () => {
    await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Facts updated');
    const { entries } = await (await page.request.get('/api/instruments')).json();
    return (Object.values(entries) as { isin?: string | null }[]).map(facts => facts.isin);
  };
  const corrected = dialog.getByLabel('Corrected ISIN');
  await expect(corrected).toHaveCount(0);
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer factsheet');
  await pick('Correct it');
  await corrected.fill('US0378331005');
  expect(await savedAs()).toContain('US0378331005');
  await pick('Mark as unknown');
  await expect(corrected).toHaveCount(0);
  await expect(dialog).toContainText('stops it matching others');
  expect(await savedAs()).toContain(null);
  await pick('Use the source’s ISIN');
  expect(await savedAs()).not.toContain(null);
  await page.keyboard.press('Escape');
});

test('research names one next step, and a sector correction leaves the name and class to the source', async ({
  page,
}) => {
  const saved = await (await page.request.get('/api/instruments')).json();
  for (const key of Object.keys(saved.entries)) {
    const { revision } = await (await page.request.get('/api/instruments')).json();
    await page.request.post('/api/instruments/save', {
      data: { keys: [key], facts: null, expectedRevision: revision },
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/investments');
  await chooseView(page, 'Facts and overlap');
  await expect(page.getByText('Sectors known')).toHaveCount(0);
  await expect(page.getByText('No sector or country facts yet')).toBeVisible();
  await page.getByRole('button', { name: /^Add facts for / }).click();
  const dialog = page.getByRole('dialog', { name: /^Facts for / });
  await expect(dialog.getByText(/From your source/).first()).toBeVisible();
  await dialog.getByLabel('Sector', { exact: true }).fill('Technology');
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer factsheet');
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Facts updated');
  const { entries } = await (await page.request.get('/api/instruments')).json();
  const [facts] = Object.values(entries) as { name?: string; assetClass?: string; isin?: string; sector: string }[];
  expect(facts.sector).toBe('Technology');
  expect([facts.name, facts.assetClass, facts.isin]).toEqual([undefined, undefined, undefined]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByText('Sectors known')).toBeVisible();
  await expect(page.getByText('Biggest gap:')).toBeVisible();
});

test('a save conflict keeps the draft until the person chooses', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openHolding(page, 'AAPL');
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for AAPL', exact: true });
  await dialog.getByLabel('Sector', { exact: true }).fill('My draft');
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic note');
  const { revision } = await (await page.request.get('/api/instruments')).json();
  const facts = { asOf: '2026-10-01', reference: 'Elsewhere', annualCharge: null, constituents: [], payments: [] };
  await page.request.post('/api/instruments/save', {
    data: { keys: ['["elsewhere"]'], facts, expectedRevision: revision },
  });
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Your draft is still here');
  await expect(dialog.getByLabel('Sector', { exact: true })).toHaveValue('My draft');
  await expect(dialog.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Keep my draft', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Facts updated');
});

test('a long fund list is reviewed, searched and paged, and bad rows are named', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /^VOO,? Vanguard S&P 500 ETF\b/ }).click();
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for VOO', exact: true });
  await dialog
    .getByRole('button', { name: 'Fund holdings & costs' })
    .or(page.getByRole('combobox', { name: 'Holding facts section' }))
    .first()
    .click();
  const option = page.getByRole('option', { name: 'Fund holdings & costs', exact: true });
  if (await option.count()) await option.click();
  const lines = Array.from({ length: 60 }, (_, i) => `Holding ${i},1`);
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Name,Weight (%)', ...lines, 'Broken,lots'].join('\n')),
  });
  const importing = dialog.getByRole('region', { name: 'Fund import review', exact: true });
  await expect(importing).toContainText('60 ready to add, 1 rejected');
  await expect(importing).toContainText('Line 62, Broken: Weight isn’t a number');
  await expect(importing).toContainText('40.00% stays unknown');
  await importing.getByRole('button', { name: 'Use 60 fund holdings', exact: true }).click();
  await expect(dialog.getByRole('group', { name: /^Fund holding/ })).toHaveCount(25);
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByText('Fund holding 26', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByText('51–60 of 60', { exact: true })).toBeVisible();
  for (let row = 60; row > 50; row--) {
    await dialog.getByRole('button', { name: `Remove holding ${row}`, exact: true }).click();
  }
  await expect(dialog.getByText('26–50 of 50', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('group', { name: /^Fund holding/ })).toHaveCount(25);
  await dialog.getByLabel('Search fund holdings').fill('Holding 49');
  await expect(dialog.getByRole('group', { name: /^Fund holding/ })).toHaveCount(1);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  // One added by hand is shown to be filled in, whatever was searched for.
  await dialog.getByRole('button', { name: 'Add fund holding', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Fund holding 51', exact: true })).toBeVisible();
  await expect(dialog.getByText('51–51 of 51', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('an unsaved draft comes back after closing, until saved or discarded', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const open = async () => {
    await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).click();
    await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
    return page.getByRole('dialog', { name: 'Facts for AAPL', exact: true });
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Facts for AAPL', exact: true })).toHaveCount(0);
    await backFromPage(page);
  };
  let dialog = await open();
  expect(
    await dialog
      .locator('.form-actions')
      .last()
      .evaluate(el => getComputedStyle(el).position),
  ).toBe('sticky');
  const saved = await dialog.getByLabel('Sector', { exact: true }).inputValue();
  await dialog.getByLabel('Sector', { exact: true }).fill('Draft sector');
  await close();

  dialog = await open();
  await expect(dialog.getByLabel('Sector', { exact: true })).toHaveValue('Draft sector');
  await expect(dialog.getByText('Your unsaved changes from earlier are back.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Discard them', exact: true }).click();
  await expect(dialog.getByLabel('Sector', { exact: true })).toHaveValue(saved);
  await expect(dialog.getByText('Your unsaved changes from earlier are back.')).toHaveCount(0);
  await close();

  dialog = await open();
  await expect(dialog.getByLabel('Sector', { exact: true })).toHaveValue(saved);
  await dialog.getByLabel('Sector', { exact: true }).fill('Technology');
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer factsheet');
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Facts updated');
  await close();

  dialog = await open();
  await expect(dialog.getByLabel('Sector', { exact: true })).toHaveValue('Technology');
  await expect(dialog.getByText('Your unsaved changes from earlier are back.')).toHaveCount(0);
});

/** Opens the fund section of VOO's facts; at phone width the section switch is a select. */
async function openFundFacts(page: Page) {
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /^VOO,? Vanguard S&P 500 ETF\b/ }).click();
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for VOO', exact: true });
  await dialog.getByRole('combobox', { name: 'Holding facts section', exact: true }).click();
  await page.getByRole('option', { name: 'Fund holdings & costs', exact: true }).click();
  return dialog;
}
async function clearFacts(page: Page) {
  const facts = await (await page.request.get('/api/instruments')).json();
  if (Object.keys(facts.entries).length) {
    await page.request.post('/api/instruments/save', {
      data: { keys: Object.keys(facts.entries), facts: null, expectedRevision: facts.revision },
    });
  }
}

test('a fund file with unfamiliar headings is mapped by column, and shown holdings change in one step', async ({
  page,
}) => {
  await clearFacts(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openFundFacts(page);
  const lines = Array.from({ length: 30 }, (_, i) => `R${i},Example ${i},2,${i < 12 ? 'Germany' : 'Japan'}`);
  await dialog.getByLabel('Import fund holdings CSV into this draft', { exact: true }).setInputFiles({
    name: 'synthetic-unfamiliar.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Ref,Label,Share,Where', ...lines].join('\n')),
  });
  const importing = dialog.getByRole('region', { name: 'Fund import review', exact: true });
  await expect(importing).toContainText('Choose the columns with each holding’s name and weight.');
  await expect(importing.getByRole('button', { name: /^Use / })).toHaveCount(0);
  for (const [field, column] of [
    ['Name', 'Label'],
    ['Weight', 'Share'],
    ['Country', 'Where'],
  ]) {
    await importing.getByRole('combobox', { name: `${field} column`, exact: true }).click();
    await page.getByRole('option', { name: column, exact: true }).click();
  }
  await expect(importing).toContainText('30 ready to add, 0 rejected');
  await expect(importing).toContainText('40.00% stays unknown');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await importing.getByRole('button', { name: 'Use 30 fund holdings', exact: true }).click();
  // Countries came by name, are kept as codes, and show by name again.
  await expect(dialog.getByRole('combobox', { name: 'Country of fund holding 1', exact: true })).toHaveText('Germany');

  await dialog.getByLabel('Search fund holdings').fill('Example 1');
  await expect(dialog.getByRole('group', { name: /^Fund holding \d/ })).toHaveCount(11);
  await dialog.getByLabel('Sector to set', { exact: true }).fill('Industrials');
  await dialog.getByRole('button', { name: 'Set sector for 11 shown', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Sector set for 11 shown.' })).toBeVisible();
  const sector = (row: number) =>
    dialog.getByRole('group', { name: `Fund holding ${row}`, exact: true }).getByLabel('Sector', { exact: true });
  await expect(sector(2)).toHaveValue('Industrials');
  await dialog.getByLabel('Search fund holdings').fill('');
  await expect(sector(3)).toHaveValue('');

  await dialog.getByRole('combobox', { name: 'Set country for all 30', exact: true }).click();
  await page.getByRole('combobox', { name: /^Search set country for all 30$/i }).fill('Ireland');
  await page.getByRole('option', { name: 'Ireland', exact: true }).click();
  const country = (row: number) =>
    dialog.getByRole('combobox', { name: `Country of fund holding ${row}`, exact: true });
  await expect(country(1)).toHaveText('Ireland');
  await expect(country(25)).toHaveText('Ireland');
  await dialog.getByRole('button', { name: 'Undo change to shown holdings', exact: true }).click();
  await expect(country(1)).toHaveText('Germany');
  await expect(country(25)).toHaveText('Japan');
  await expect(sector(2)).toHaveValue('Industrials');

  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer file');
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Facts updated' })).toBeVisible();
  const stored = await (await page.request.get('/api/instruments')).json();
  const [saved] = Object.values(stored.entries) as { constituents: { sector: string; country: string }[] }[];
  expect(saved.constituents.filter(c => c.sector === 'Industrials')).toHaveLength(11);
  expect([...new Set(saved.constituents.map(c => c.country))].sort()).toEqual(['DE', 'JP']);
  await page.keyboard.press('Escape');
  await clearFacts(page);
});

test('a large synthetic fund draws one page of its list, and a file over the limit keeps its largest holdings', async ({
  page,
}) => {
  await clearFacts(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openFundFacts(page);
  const file = (rows: number, weight: (i: number) => string) =>
    Buffer.from(
      [
        'Example Total Market Fund',
        'Holdings as of,2026-09-30',
        '',
        'Ticker,Holding,Market Value,% of Net Assets,Location',
        ...Array.from({ length: rows }, (_, i) => `S${i},Synthetic holding ${i},100,${weight(i)},United States`),
      ].join('\n'),
    );
  const input = dialog.getByLabel('Import fund holdings CSV into this draft', { exact: true });
  await input.setInputFiles({ name: 'synthetic-2000.csv', mimeType: 'text/csv', buffer: file(2000, () => '0.04') });
  const importing = dialog.getByRole('region', { name: 'Fund import review', exact: true });
  // Recognised issuer headings go straight to the review, past the lines about the fund.
  await expect(importing).toContainText(/2\D?000 ready to add, 0 rejected/);
  await expect(importing).toContainText('20.00% stays unknown');
  await importing.getByRole('button', { name: /^Use 2\D?000 fund holdings$/ }).click();
  await expect(dialog.getByText('1–25 of 2000', { exact: true })).toBeVisible();
  // Only one page of rows is rendered, however long the list.
  expect(await dialog.locator('fieldset.facts-row').count()).toBe(25);
  await dialog.getByLabel('Search fund holdings').fill('Synthetic holding 1999');
  await expect(dialog.getByRole('group', { name: /^Fund holding \d/ })).toHaveCount(1);
  await dialog.getByLabel('Search fund holdings').fill('');
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByText('26–50 of 2000', { exact: true })).toBeVisible();
  await dialog.getByLabel('Reference', { exact: true }).fill('Synthetic issuer file');
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: 'Facts updated' })).toBeVisible();
  const stored = await (await page.request.get('/api/instruments')).json();
  const [saved] = Object.values(stored.entries) as { constituents: { country: string }[] }[];
  expect(saved.constituents).toHaveLength(2000);
  expect(saved.constituents.every(c => c.country === 'US')).toBeTruthy();

  // 5,200 rows: the largest 5,000 by weight are kept and the rest is reported.
  await input.setInputFiles({
    name: 'synthetic-5200.csv',
    mimeType: 'text/csv',
    buffer: file(5200, i => (i < 100 ? '0.5' : '0.0095')),
  });
  await expect(importing).toContainText(/5\D?200 ready to add, 0 rejected/);
  await expect(importing).toContainText(/A fund keeps up to 5\D?000 holdings/);
  await expect(importing).toContainText('the other 200 (1.90%) would stay unknown');
  await expect(importing).toContainText(/2\D?000 already in this draft/);
  await importing.getByRole('button', { name: /^Keep largest 5\D?000$/ }).click();
  await expect(dialog.getByText('1–25 of 5000', { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('group', { name: 'Fund holding 1', exact: true }).getByLabel('Name', { exact: true }),
  ).toHaveValue('Synthetic holding 0');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  // The note from the first save is still showing, so wait for the stored facts instead.
  await dialog.getByRole('button', { name: 'Save facts', exact: true }).click();
  await expect
    .poll(async () => {
      const kept = await (await page.request.get('/api/instruments')).json();
      return (Object.values(kept.entries) as { constituents: unknown[] }[])[0]?.constituents.length;
    })
    .toBe(5000);
  await page.keyboard.press('Escape');
  await clearFacts(page);
});

test('funds holding the same are paired by how much they share, and what is held twice is named once', async ({
  page,
}) => {
  const ONE = 'XX0000000019';
  const keys: Record<string, string> = {};
  // A second fund and a share's ISIN in the demo's own holdings, so the synthetic overlap below has something to meet.
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    for (const account of Object.values(data.accounts) as {
      holdings?: { key: string; symbol: string; name: string; assetClass: string; isin: string | null }[];
    }[]) {
      for (const h of account.holdings ?? []) {
        if (h.symbol === 'ASML') Object.assign(h, { assetClass: 'ETF', name: 'Example World Fund' });
        if (h.symbol === 'AAPL') h.isin = ONE;
        keys[h.symbol] = h.key;
      }
    }
    await route.fulfill({ json: data });
  });
  await page.route('**/api/funds/overlap', route =>
    route.fulfill({
      json: {
        funds: {
          [keys.VOO]: { source: 'Example issuer', via: null, asOf: '2026-09-30', count: 500, lines: [[ONE, 7]] },
          [keys.ASML]: { source: 'Example issuer', via: 'same', asOf: null, count: 1500, lines: [[ONE, 4]] },
        },
        names: { [ONE]: 'Example One' },
        pairs: [{ a: keys.VOO, b: keys.ASML, percent: 62, shared: 480 }],
      },
    }),
  );
  await page.goto('/#/investments');
  await chooseView(page, 'Facts and overlap');
  const pairs = page.locator('section', { has: page.getByRole('heading', { name: 'Funds holding the same' }) });
  // Each fund as rows show a security (ticker, then its name), and the pair named in full for screen readers.
  const pair = pairs.getByRole('listitem', { name: 'Vanguard S&P 500 ETF and Example World Fund' });
  await expect(pair.locator('.identity-text').getByText('VOO', { exact: true })).toBeVisible();
  await expect(pair.getByText('Example World Fund', { exact: true })).toBeVisible();
  await expect(pair.getByText('62%', { exact: true })).toBeVisible();
  await expect(pairs.getByText('1 fund is read from a fund on the same index.')).toBeVisible();
  const routes = page.locator('section', {
    has: page.getByRole('heading', { name: 'What you own through different routes' }),
  });
  // Named as you hold it yourself, not as the issuer writes it.
  await routes.locator('summary').filter({ hasText: 'Apple' }).click();
  await expect(routes.getByText('3 routes')).toBeVisible();
  // A route names the fund by its ticker, with its name beneath, and its amount on the same line.
  await expect(routes.getByRole('button', { name: 'Through ASML' })).toBeVisible();
  await expect(routes.getByText('Holdings of a fund on the same index', { exact: true })).toBeVisible();
  await expect(routes.getByRole('button', { name: /^Held directly as / })).toBeVisible();
  await expect(routes.getByText(/Compared the holdings of 2 funds\./)).toBeVisible();
});

for (const [what, voo, other, labels] of [
  ['on different exchanges', { exchange: 'ARCX' }, { exchange: 'XAMS' }, ['ARCX', 'XAMS']],
  // One exchange: only the ISINs tell them apart.
  [
    'on one exchange with different ISINs',
    { exchange: 'XLON', isin: 'XX0000000021' },
    { exchange: 'XLON', isin: 'XX0000000022' },
    ['XX0000000021', 'XX0000000022'],
  ],
] as const) {
  test(`two funds with one ticker ${what} are told apart in the routes list`, async ({ page }) => {
    const ONE = 'XX0000000019';
    const keys: Record<string, string> = {};
    await page.route('**/api/insights', async route => {
      const data = await (await route.fetch()).json();
      for (const account of Object.values(data.accounts) as {
        holdings?: {
          key: string;
          symbol: string;
          name: string;
          assetClass: string;
          isin: string | null;
          exchange: string | null;
        }[];
      }[]) {
        for (const h of account.holdings ?? []) {
          keys[h.symbol] = h.key;
          if (h.symbol === 'VOO') Object.assign(h, voo);
          // A second fund that trades under the same ticker elsewhere.
          if (h.symbol === 'ASML') {
            Object.assign(h, { assetClass: 'ETF', name: 'Example World Fund', symbol: 'VOO', ...other });
          }
          if (h.symbol === 'AAPL') h.isin = ONE;
        }
      }
      await route.fulfill({ json: data });
    });
    await page.route('**/api/funds/overlap', route =>
      route.fulfill({
        json: {
          funds: {
            [keys.VOO]: { source: 'Example issuer', via: null, asOf: '2026-09-30', count: 500, lines: [[ONE, 7]] },
            [keys.ASML]: { source: 'Example issuer', via: null, asOf: '2026-09-30', count: 1500, lines: [[ONE, 4]] },
          },
          names: { [ONE]: 'Example One' },
          pairs: [],
        },
      }),
    );
    await page.goto('/#/investments');
    await chooseView(page, 'Facts and overlap');
    const routes = page.locator('section', {
      has: page.getByRole('heading', { name: 'What you own through different routes' }),
    });
    await routes.locator('summary').filter({ hasText: 'Apple' }).click();
    const through = routes.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Through VOO' }) });
    await expect(through).toHaveCount(2);
    for (const label of labels) await expect(through.filter({ hasText: label })).toHaveCount(1);
    // The share held directly has a ticker of its own, so nothing is added to it.
    await expect(
      routes.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Held directly as / }) }),
    ).not.toContainText(new RegExp(labels.join('|')));
  });
}

test('fund holdings that could not be read say so, and a retry reads them again', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/funds/overlap', route =>
    ++reads === 1
      ? route.fulfill({ status: 500, json: { error: 'Unavailable' } })
      : route.fulfill({ json: { funds: {}, names: {}, pairs: [] } }),
  );
  await page.goto('/#/investments');
  await chooseView(page, 'Facts and overlap');
  const failed = page.getByRole('alert').filter({ hasText: 'Couldn’t load your funds’ holdings.' });
  await expect(failed).toBeVisible();
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(failed).toBeHidden();
  expect(reads).toBe(2);
});
