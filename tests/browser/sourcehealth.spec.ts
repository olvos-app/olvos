// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Accounts to check on Overview: each account with its own reason and the one place to fix it, reached by keyboard,
// closed with Escape back to where it was opened, and never wider than the screen.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace } from './setup';

for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`accounts to check name each reason and its own action, by keyboard, at ${width} px`, async ({ page }) => {
    const workspace = demoWorkspace();
    const at = (id: string) => workspace.accounts.find(a => a.id === id)!;
    // A bank account whose access has expired, a card whose last sync failed, and an apartment valued months ago.
    at('cash').source = {
      providerId: 'test-bank',
      connectionId: 'synthetic-bank',
      externalAccountId: 'synthetic-cash',
      asOf: new Date().toISOString(),
    };
    at('rev').source = {
      providerId: 'test-bank',
      connectionId: 'synthetic-card',
      externalAccountId: 'synthetic-card',
      asOf: new Date().toISOString(),
    };
    at('rev').name = 'Example travel card with a long name that has to wrap on a phone';
    at('home').asOf = '2026-03-01';
    await loadWorkspace(page, workspace);
    await page.route('**/api/sources', route =>
      route.fulfill({
        json: {
          providers: [],
          connections: [
            { id: 'synthetic-bank', status: 'expired', consentExpiresAt: '2000-01-01T00:00:00Z' },
            { id: 'synthetic-card', status: 'ready', lastError: 'Synthetic failure' },
          ],
        },
      }),
    );
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/overview');
    const area = page.getByRole('complementary', { name: 'Data needing attention', exact: true });
    await expect(area).toContainText('3 accounts to check');
    await expect(area).toHaveClass(/urgent/);
    // The most urgent account is shown on the card; the rest wait behind Show all.
    await expect(area.locator('.health-list li')).toHaveCount(1);
    await expect(area.locator('.health-list')).toContainText(/Bank access expired|The last sync failed/);
    const chip = area.locator('.attention-more');
    await expect(chip).toHaveText('Show all 3');
    // Opened from the keyboard.
    await chip.focus();
    await page.keyboard.press('Enter');
    // The rest unfold in the card, not over the next one.
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    const list = area.locator('.health-list');
    await expect(list.locator('li')).toHaveCount(3);
    const row = (name: string | RegExp) => list.locator('li').filter({ hasText: name });
    await expect(row('Everyday account')).toContainText('Bank access expired');
    await expect(row('Everyday account').getByRole('button')).toHaveText('Open sources');
    await expect(row('Example travel card')).toContainText('The last sync failed');
    await expect(row('Example travel card').getByRole('button')).toHaveText('Open sources');
    await expect(row('Apartment')).toContainText(/Value is \d+ days old/);
    await expect(row('Apartment').getByRole('button')).not.toHaveText('Open sources');
    // A long name wraps rather than being cut to its first words.
    const name = row('Example travel card').locator('strong');
    expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    expect(await fitsWidth(page)).toBeTruthy();
    // Pressed again it folds back to the most urgent one, focus staying on it.
    await page.keyboard.press('Enter');
    await expect(list.locator('li')).toHaveCount(1);
    await expect(chip).toBeFocused();
    // The apartment's action goes where its value is kept.
    await chip.click();
    await expect(chip).toHaveText('Show fewer');
    await row('Apartment').getByRole('button').click();
    await expect(page).toHaveURL(/#\/assets/);
  });
}
