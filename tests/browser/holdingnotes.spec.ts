// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A person's own note and tags on a holding and on a closed position; the trade journal shows results by tag.
import { expect, test } from './clock';
import { choose, chooseView, openHolding } from './controls';
import { fitsWidth } from './setup';

for (const width of [1280, 390]) {
  test(`notes and tags on a holding and a closed position at ${width}px, with results by tag in the journal`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    for (const kind of ['holding', 'trade']) {
      const saved = await (await page.request.get('/api/holdings/notes')).json();
      for (const key of Object.keys(saved[`${kind}s`])) {
        await page.request.post('/api/holdings/notes/save', { data: { kind, key, note: '', tags: [] } });
      }
    }
    await page.setViewportSize({ width, height: 900 });
    await openHolding(page, 'AAPL');
    await choose(page, 'Holding sections', 'Your notes');
    const note = page.getByRole('textbox', { name: 'Note', exact: true });
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();
    await note.fill('Bought for the long run; sell only if the business changes.');
    await page.getByRole('combobox', { name: 'Tags', exact: true }).fill('Core，long term'); // a Chinese comma separates tags too
    await save.click();
    await expect(page.getByRole('status')).toHaveText('Saved');
    await page.reload();
    await choose(page, 'Holding sections', 'Your notes');
    await expect(note).toHaveValue('Bought for the long run; sell only if the business changes.');
    await expect(page.getByRole('combobox', { name: 'Tags', exact: true })).toHaveValue('Core, long term');
    expect(await fitsWidth(page)).toBeTruthy();

    await page.goto('/#/investments/ibkr');
    await choose(page, 'Source sections', 'Closed positions');
    const add = page.getByRole('button', { name: /^Add a note on / }).first();
    await add.click();
    const dialog = page.getByRole('dialog', { name: /^Note on / });
    await dialog.getByRole('textbox', { name: 'Note', exact: true }).fill('Needed the cash for the move.');
    await dialog.getByRole('combobox', { name: 'Tags', exact: true }).fill('life');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.trade-note').first()).toContainText('Needed the cash for the move.');
    await expect(page.getByRole('button', { name: /^Edit your note on / })).toHaveCount(1);
    expect(await fitsWidth(page)).toBeTruthy();

    await page.goto('/#/investments');
    await chooseView(page, 'Activity');
    const journal = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Trade journal' }) });
    await expect(journal.getByRole('heading', { name: 'Result by your tags' })).toBeVisible();
    const list = (title: string) =>
      journal
        .locator('.fee-grid > div')
        .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
        .locator('li');
    await expect(list('Result by your tags')).toHaveText([/^life1 closed, 1 won/]);
    // Beside it, what is held now under each tag: the holding noted above.
    await expect(list('Held now, by your tags')).toHaveText([
      /^Core1 holding, €[\d,.]+\+€/,
      /^long term1 holding, €[\d,.]+\+€/,
    ]);

    // With the closed positions and the journal on one page, a changed tag shows in the journal at once.
    await chooseView(page, 'Everything');
    // On a phone the table's filters fold behind one button.
    const filters = page.getByRole('button', { name: 'Filters', exact: true }).first();
    if ((await filters.isVisible()) && (await filters.getAttribute('aria-expanded')) !== 'true') await filters.click();
    await page.getByRole('button', { name: 'Closed', exact: true }).click();
    await page
      .getByRole('button', { name: /^Edit your note on / })
      .first()
      .click();
    await dialog.getByRole('combobox', { name: 'Tags', exact: true }).fill('moving house');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(list('Result by your tags')).toHaveText([/^moving house1 closed, 1 won/]);
  });
}

test('a synced holding’s page leads with Write a note, which opens Your notes on the note field', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openHolding(page, 'AAPL');
  await expect(page.getByRole('heading', { level: 1, name: /Apple/ })).toBeVisible();
  await page.getByRole('button', { name: 'Write a note' }).filter({ visible: true }).click();
  await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toBeFocused();
});
