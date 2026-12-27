// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Life events in Planning → Retirement: added in a dialog, described in words, counted by the plan, and removable.
import { expect, test } from './clock';
import { chartStyle } from './controls';

test('a life event changes the retirement plan and can be removed', async ({ page }) => {
  await page.goto('/#/planning/retirement');
  const atRetirement = page
    .locator('.stat')
    .filter({ has: page.locator(':scope > span', { hasText: /^At \d+$/ }) })
    .locator('strong');
  await expect(atRetirement).toBeVisible();
  const before = await atRetirement.textContent();
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Life events' }) });
  await card.getByRole('button', { name: 'Add a life event' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a life event' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('A home');
  await dialog.getByRole('textbox', { name: 'Year' }).fill('2028');
  // Typed key by key with a thousands comma, as a person would: 50,000 is fifty thousand, never 50.
  await dialog.getByRole('textbox', { name: /^Cost/ }).pressSequentially('50,000');
  await expect(dialog.getByRole('textbox', { name: /^Cost/ })).toHaveValue('50,000');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByText('A home', { exact: true })).toBeVisible();
  await expect(card).toContainText(/in 2028, at \d+/);
  // A €50K cost before retirement leaves less at retirement.
  await expect(atRetirement).not.toHaveText(before!);
  const chart = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Your savings by age' }) });
  await expect(chart.locator('.plot-mark')).toHaveCount(1);
  await chartStyle(chart, 'Table');
  await expect(chart.getByRole('rowheader', { name: /, A home$/ })).toHaveCount(1);
  await chartStyle(chart, 'Line');
  await card.getByRole('button', { name: 'Add a life event' }).click();
  const second = page.getByRole('dialog', { name: 'Add a life event' });
  await second.getByRole('textbox', { name: 'Name' }).fill('Parental leave');
  await second.getByRole('button', { name: 'A break from saving' }).click();
  await expect(second.getByRole('textbox', { name: /^Cost|^Each month/ })).toHaveCount(0);
  await second.getByRole('textbox', { name: 'From the year' }).fill('2027');
  await second.getByRole('textbox', { name: 'For how many years' }).fill('2');
  await second.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toContainText(/No saving for 2 years from 2027, ages \d+–\d+/);
  const saved = (await (await page.request.get('/api/planning/events')).json()).events;
  expect(saved.map((e: { name: string }) => e.name)).toEqual(['Parental leave', 'A home']);
  expect(saved.find((e: { name: string }) => e.name === 'A home').amount).toBe(50000);
  await card.getByRole('button', { name: 'Edit A home' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit life event' });
  await edit.getByRole('button', { name: 'Remove', exact: true }).click();
  await edit.getByRole('button', { name: 'Remove it' }).click();
  await expect(card.getByText('A home', { exact: true })).toHaveCount(0);
  expect(
    (
      await page.request.post('/api/planning/events/save', { data: { name: 'x', kind: 'yearly', year: 2030 } })
    ).status(),
  ).toBe(400);
});
