// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Changing a payment's category: whether it covers this one or similar ones is chosen above Save, and is what is sent.
import { expect, test } from './clock';
import { loadWorkspace } from './setup';

for (const scope of ['Only this one', 'Similar ones'] as const) {
  test(`a new category covers what was chosen: ${scope}`, async ({ page }) => {
    await loadWorkspace(page);
    await page.route('**/api/categories/similar', route => {
      const match = route.request().postDataJSON().match ?? 'corner shop';
      return route.fulfill({
        json: { match, count: 6, uncategorized: 4, manual: 0, examples: ['Corner shop 1', 'Corner shop 2'] },
      });
    });
    let sent: { category: string; match: string } | undefined;
    await page.route('**/api/transactions/category', route => {
      sent = route.request().postDataJSON();
      return route.fulfill({ json: {} });
    });
    await page.goto('/#/cash-flow');
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 600 });
    await page.locator('.category-chip:visible').first().click();
    const editor = page.locator('.category-pop');
    const choices = editor.getByRole('group', { name: 'Apply to' });
    await expect(choices.getByRole('button', { name: 'Similar ones' })).toHaveAttribute('aria-pressed', 'true');
    await expect(editor.getByRole('status')).toBeInViewport({ ratio: 1 });
    await expect(editor.getByRole('status')).toHaveText('6 transactions, 4 without a category');
    await choices.getByRole('button', { name: scope }).click();
    await expect(editor.getByRole('textbox', { name: 'Text to match' })).toHaveCount(scope === 'Similar ones' ? 1 : 0);
    // In a low window the panel scrolls, and Save stays on the screen.
    await expect(editor.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toHaveCount(0);
    expect(sent?.match).toBe(scope === 'Similar ones' ? 'corner shop' : '');
  });
}
