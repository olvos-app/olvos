// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// An answer that comes after the person went on: it never changes what they chose or typed meanwhile, and what it
// saved is still counted.
import { expect, type Page, test } from './clock';
import { choose, openHolding } from './controls';
import { loadWorkspace, setUpAssistant } from './setup';

const account = (id: string, kind: string, amount: string) => ({
  id,
  name: `Synthetic ${id}`,
  institution: 'Example',
  kind,
  currency: 'EUR',
  amount,
  asOf: '2026-10-01',
  fx: '1',
  fxDate: '2026-10-01',
});
const payment = (id: string, date: string, description: string, amount: string, kind = 'Expense') => ({
  id,
  date,
  description,
  amount,
  kind,
  category: kind === 'Income' ? 'Other income' : 'Shopping',
  accountId: 'bank',
});
const workspace = (accounts: object[], transactions: object[] = []) => ({
  version: 1,
  demo: false,
  accounts,
  transactions,
});

/** Holds the answers to an address until `release`; `asked` counts the requests that reached it. */
async function hold(page: Page, address: string, json?: object) {
  const gate = Promise.withResolvers<void>();
  const held = { asked: 0, release: gate.resolve };
  await page.route(`**/api/${address}`, async route => {
    held.asked += 1;
    await gate.promise;
    await (json ? route.fulfill({ json }) : route.fallback());
  });
  return held;
}

test('a category kept to one payment stays that way when the suggestion for similar ones comes late', async ({
  page,
}) => {
  const rows = ['05', '06', '07'].map(day => payment(`p${day}`, `2026-10-${day}`, 'QORVEX STORE', '40.00'));
  await loadWorkspace(page, workspace([account('bank', 'Cash', '500.00')], rows));
  const similar = await hold(page, 'categories/similar');
  await page.goto('/#/cash-flow');
  await page
    .getByRole('button', { name: /^Category: .* Change$/ })
    .first()
    .click();
  const choice = page.getByRole('button', { name: 'Only this one' });
  await choice.click();
  await expect.poll(() => similar.asked).toBeGreaterThan(0);
  const answered = page.waitForResponse('**/api/categories/similar');
  similar.release();
  await (await answered).finished();
  await page.getByRole('combobox', { name: 'Category' }).last().click();
  await page.getByRole('option', { name: 'Groceries' }).click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  const saved = page.waitForRequest('**/api/transactions/category');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).postDataJSON()).toMatchObject({ match: '' });
});

test('what is typed while a receipt is read stays', async ({ page }) => {
  await loadWorkspace(page, workspace([account('wallet', 'Cash', '120.00')]));
  await setUpAssistant(page);
  const reading = await hold(page, 'receipts/read', {
    merchant: 'Wrong Shop',
    date: '2026-10-18',
    total: '99.00',
    currency: 'EUR',
  });
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'Add a payment' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a payment' });
  const allow = dialog.getByRole('switch', { name: 'Read receipts with Ollama' });
  await allow.click();
  await expect(allow).toHaveAttribute('aria-checked', 'true');
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await dialog.locator('input[type=file]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
  await expect.poll(() => reading.asked).toBe(1);
  await dialog.getByLabel('Amount (EUR)').fill('25.00');
  await dialog.getByLabel('What it was for').fill('Right Shop');
  reading.release();
  // What was left alone is still filled in.
  await expect(dialog.getByLabel('Day')).toHaveValue('2026-10-18');
  await expect(dialog.getByLabel('Amount (EUR)')).toHaveValue('25.00');
  await expect(dialog.getByLabel('What it was for')).toHaveValue('Right Shop');
});

test('a value is saved once, and the next one typed meanwhile stays', async ({ page }) => {
  await loadWorkspace(page, workspace([account('home', 'Property', '200.00')]));
  await page.goto('/#/assets/home');
  await page.getByRole('button', { name: 'Update value', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const saving = await hold(page, 'valuations/save');
  await dialog.getByLabel('Value (EUR)').fill('300');
  const save = dialog.getByRole('button', { name: 'Save value', exact: true });
  await save.click();
  await expect.poll(() => saving.asked).toBe(1);
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Value (EUR)').fill('400');
  await dialog.getByLabel('Value (EUR)').press('Enter');
  saving.release();
  await expect(save).toBeEnabled();
  await expect(dialog.getByRole('list', { name: 'Past values' })).toContainText('€300.00');
  await expect(dialog.getByLabel('Value (EUR)')).toHaveValue('400');
  expect(saving.asked).toBe(1);
});

test('a match confirmed as its list closes is still counted on the page', async ({ page }) => {
  const rows = [
    payment('buy', '2026-10-05', 'QORVEX STORE', '40.00'),
    payment('back', '2026-10-09', 'QORVEX REFUND', '40.00', 'Income'),
  ];
  await loadWorkspace(page, workspace([account('bank', 'Cash', '500.00')], rows));
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: /^Review \d+ items?$/ }).click();
  await page
    .getByRole('dialog', { name: 'To review' })
    .getByRole('button', { name: /possible transfer/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Review matches' });
  const confirming = await hold(page, 'matches/confirm');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => confirming.asked).toBe(1);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  const again = page.waitForRequest(request => request.url().endsWith('/api/transactions'));
  confirming.release();
  await again;
});

test('the net worth chart says it is loading while it still shows the last range', async ({ page }) => {
  await loadWorkspace(page);
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth', exact: true });
  const chart = hero.locator('.hero-chart');
  await expect(chart.getByRole('slider')).toBeVisible();
  await expect(chart).toHaveAttribute('aria-busy', 'false');
  // On the page, not the screen: pressing a range may scroll it on a phone.
  const room = () =>
    chart.evaluate(node => {
      const { top, height } = node.getBoundingClientRect();
      return [Math.round(top + scrollY), Math.round(height)];
    });
  const before = await room();
  const history = await hold(page, 'insights');
  await hero
    .getByRole('group', { name: 'Chart range', exact: true })
    .getByRole('button', { name: '1M', exact: true })
    .click();
  await expect.poll(() => history.asked).toBeGreaterThan(0);
  await expect(chart).toHaveAttribute('aria-busy', 'true');
  await expect(chart.getByRole('status')).toContainText('Loading');
  for (const part of [chart, hero.locator('.hero-why'), hero.locator('.hero-since').first()]) {
    await expect(part).toHaveCSS('opacity', '0.45');
  }
  expect(await room()).toEqual(before);
  history.release();
  await expect(chart).toHaveAttribute('aria-busy', 'false');
  await expect(chart).toHaveCSS('opacity', '1');
});

test('notes that couldn’t be read again say so, and keep what is typed', async ({ page }) => {
  await loadWorkspace(page);
  await openHolding(page, 'AAPL');
  await choose(page, 'Holding sections', 'Your notes');
  const note = page.getByRole('textbox', { name: 'Note', exact: true });
  await note.fill('Kept for the long run.');
  await page.route('**/api/holdings/notes', route => route.fulfill({ status: 500, json: { error: 'synthetic' } }));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Your notes could not be read.')).toBeVisible();
  await expect(note).toHaveValue('Kept for the long run.');
  await page.unroute('**/api/holdings/notes');
  await page.getByRole('alert').filter({ hasText: 'Your notes' }).getByRole('button').click();
  await expect(page.getByText('Your notes could not be read.')).toHaveCount(0);
  await expect(note).toHaveValue('Kept for the long run.');
  await page.request.post('/api/holdings/notes/save', { data: { kind: 'holding', key: 'AAPL', note: '', tags: [] } });
});
