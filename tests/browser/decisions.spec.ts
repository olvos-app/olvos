// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A decision: asked against today's figures, an option changed and its effects seen beside it, chosen, kept.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

for (const width of [390, 1280]) {
  test(`a question weighed against today's figures, chosen and kept (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/planning/decisions');
    // WebKit can lose a fill made while the page is still reading what it shows.
    await expect(page.getByText('No decisions yet.')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Question').fill('Take three months off?');
    await page.getByRole('button', { name: 'Weigh it' }).click();
    const decision = page.getByRole('region', { name: 'Take three months off?' });
    await expect(decision).toBeVisible();
    await expect(decision).toContainText(/Figures from /);
    const change = decision.locator('fieldset.decision-option').nth(1);
    const before = await change.locator('.decision-effects').innerText();
    await change.getByLabel('Income change a month').fill('-2000');
    await expect(change.locator('.decision-effects')).not.toHaveText(before);
    await expect(change).toContainText('Kept a month');
    await decision.getByLabel('Chosen').click();
    await page.getByRole('option', { name: 'The change' }).click();
    await decision.getByLabel('Why, in a line').fill('Time with family.');
    await decision.getByRole('button', { name: 'Save' }).click();
    await expect(decision.getByRole('alert')).toHaveCount(0);
    expect(await fitsWidth(page)).toBeTruthy();

    await page.reload();
    await expect(page.getByRole('button', { name: /Take three months off\?.*Chose The change/ })).toBeVisible();
    const saved = (await (await page.request.get('/api/decisions')).json()).decisions[0];
    expect(saved.options[1].income).toBe('-2000');
    expect(saved.chosen.why).toBe('Time with family.');
  });
}

test('on a phone an empty question says why, a long one wraps, alike options say so and a double tap keeps it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/#/planning/decisions');
  await page.getByRole('button', { name: 'Weigh it' }).click();
  await expect(page.locator('.decision-ask .form-error')).toHaveText('Fill this in.');
  const long = 'Can I afford a €3,000 holiday in the spring if the bonus comes late?';
  await page.getByLabel('Question').fill(long);
  await page.getByRole('button', { name: 'Weigh it' }).click();
  const decision = page.getByRole('region', { name: long });
  const question = decision.getByRole('textbox', { name: 'Question' });
  await expect(question).toHaveValue(long);
  // Nothing cut: the whole question shows.
  expect(await question.evaluate(el => el.scrollHeight <= el.clientHeight + 2)).toBeTruthy();
  await expect(decision.getByRole('status')).toContainText('Both options are the same so far');
  await expect(decision.locator('.plot')).toHaveCount(0);
  await decision.locator('fieldset.decision-option').nth(1).getByLabel('Income change a month').fill('-500');
  await expect(decision.getByText('Both options are the same so far')).toHaveCount(0);
  // Remove, then a second tap in the same place keeps it.
  const remove = decision.getByRole('button', { name: 'Remove', exact: true });
  await remove.scrollIntoViewIfNeeded();
  const box = (await remove.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(decision.getByRole('button', { name: 'Yes, remove' })).toBeVisible();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(decision.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  expect((await (await page.request.get('/api/decisions')).json()).decisions).toHaveLength(1);
  expect(await fitsWidth(page)).toBeTruthy();
});
