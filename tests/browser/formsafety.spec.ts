// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Forms take what a phone can type, and never keep one thing's values as another's.
import { expect, test } from './clock';
import { chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test.beforeEach(async ({ page }) => {
  await loadWorkspace(page);
});

test('a cost is entered in a decision without a minus key, and closing it keeps what was typed', async ({ page }) => {
  for (const { id } of (await (await page.request.get('/api/decisions')).json()).decisions) {
    await page.request.post('/api/decisions/remove', { data: { id } });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/decisions');
  // The page has drawn its list: `fill` in WebKit loses its text to a drawing that lands in the middle of it.
  await expect(page.getByText('No decisions yet.')).toBeVisible();
  await page.getByLabel('Question').fill('A new roof?');
  await page.getByRole('button', { name: 'Weigh it' }).click();
  const decision = page.getByRole('region', { name: 'A new roof?' });
  const change = decision.locator('fieldset.decision-option').nth(1);
  await change.getByRole('button', { name: 'Add a one-off' }).click();
  const cost = change.locator('.decision-oneoff .signed-field');
  const minus = cost.getByRole('button', { name: 'Minus' });
  await minus.click();
  await expect(minus).toHaveAttribute('aria-pressed', 'true');
  // An empty field takes the focus, ready for the digits a number keypad has.
  await page.keyboard.type('3000');
  await expect(cost.getByRole('textbox')).toHaveValue('-3000');
  const box = (await minus.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  const income = change.locator('.signed-field').first();
  await income.getByRole('textbox').fill('200');
  await income.getByRole('button', { name: 'Minus' }).click();
  await expect(income.getByRole('textbox')).toHaveValue('-200');
  expect(await fitsWidth(page)).toBeTruthy();
  await decision.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: /A new roof\?.*changes not saved/ }).click();
  await expect(cost.getByRole('textbox')).toHaveValue('-3000');
  await decision.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(decision.getByRole('button', { name: 'Discard changes' })).toHaveCount(0);
  const saved = (await (await page.request.get('/api/decisions')).json()).decisions[0];
  expect(saved.options[1]).toMatchObject({ income: '-200', oneOffs: [{ amount: '-3000' }] });
});

test('a yearly loss can be set in Planning without a minus key', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/growth');
  const rate = page.getByRole('textbox', { name: 'Yearly return', exact: true });
  if (!(await rate.isVisible())) await page.getByText('Assumptions', { exact: true }).click();
  await rate.fill('4');
  await rate.locator('..').getByRole('button', { name: 'Minus' }).click();
  await expect(rate).toHaveValue('-4');
  await expect(rate).not.toHaveAttribute('aria-invalid', 'true');
});

test('switching what facts apply to never carries one position’s facts into another', async ({ page }) => {
  await page.goto('/#/investments');
  await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).waitFor();
  const scope = (key: string, label: string) => ({ key, label, overridden: false, provided: null });
  await page.route('**/api/insights', async route => {
    const data = await (await route.fetch()).json();
    for (const account of Object.values(data.accounts) as { holdings: Record<string, unknown>[] }[]) {
      for (const holding of account.holdings) {
        if (holding.symbol !== 'AAPL') continue;
        holding.scopes = [scope('scope-one', 'One'), scope('scope-two', 'Two')];
      }
    }
    await route.fulfill({ json: data });
  });
  const facts = (sector: string) => ({
    sector,
    country: '',
    asOf: '2026-10-01',
    reference: 'Synthetic',
    annualCharge: null,
    constituents: [],
    payments: [],
  });
  await page.route('**/api/instruments', route =>
    route.fulfill({
      json: { revision: 'r1', entries: { 'scope-one': facts('Technology'), 'scope-two': facts('Energy') } },
    }),
  );
  await page.reload();
  await chooseView(page, 'Essentials').catch(() => {});
  await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).click();
  await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Facts for AAPL', exact: true });
  const sector = dialog.getByLabel('Sector', { exact: true });
  const applyTo = async (name: RegExp) => {
    await dialog.getByRole('combobox', { name: /apply/i }).click();
    await page.getByRole('option', { name }).click();
  };
  await applyTo(/One/);
  await expect(sector).toHaveValue('Technology');
  await applyTo(/Two/);
  await expect(sector).toHaveValue('Energy');
  await expect(dialog.getByText('Your unsaved changes from earlier are back')).toHaveCount(0);
  // What is typed for one waits for it, and only there.
  await sector.fill('Utilities');
  await applyTo(/One/);
  await expect(sector).toHaveValue('Technology');
  await applyTo(/Two/);
  await expect(sector).toHaveValue('Utilities');
  await expect(dialog.getByText('Your unsaved changes from earlier are back')).toBeVisible();
});
