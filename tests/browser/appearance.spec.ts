// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Appearance: each choice changes the page at once, by press or keyboard, is still there after a reload, can be
// put back, and at the largest text size every control stays whole inside its card.
import { expect, type Page, test } from './clock';
import { choose } from './controls';
import { fitsWidth } from './setup';

const mode = (page: Page) => page.locator('html');

for (const scheme of ['light', 'dark'] as const) {
  test(`Appearance at 390 px in the ${scheme} system theme: change, keep and put back`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/settings/appearance');
    const other = scheme === 'light' ? 'dark' : 'light';
    const themes = page
      .getByRole('group', { name: 'Light or dark', exact: true })
      .or(page.getByRole('radiogroup', { name: 'Light or dark', exact: true }));
    const theme = page
      .getByRole('radio', { name: other === 'dark' ? 'Dark' : 'Light', exact: true })
      .or(page.getByRole('button', { name: other === 'dark' ? 'Dark' : 'Light', exact: true }));
    await expect(themes.first()).toBeVisible();
    await theme.first().click();
    await expect(mode(page)).toHaveAttribute('data-theme', other);
    // An accent by keyboard: the arrows move the choice and the focus together.
    const accents = page.getByRole('radiogroup', { name: 'Accent colour', exact: true });
    const first = accents.getByRole('radio', { checked: true });
    const was = await first.getAttribute('aria-label');
    await first.focus();
    await page.keyboard.press('ArrowRight');
    const now = accents.getByRole('radio', { checked: true });
    await expect(now).toBeFocused();
    const picked = await now.getAttribute('aria-label');
    expect(picked).not.toBe(was);
    const accent = await mode(page).getAttribute('data-accent');
    // Kept after a reload.
    await page.reload();
    await expect(mode(page)).toHaveAttribute('data-theme', other);
    await expect(accents.getByRole('radio', { checked: true })).toHaveAttribute('aria-label', picked!);
    if (accent) await expect(mode(page)).toHaveAttribute('data-accent', accent);
    // The largest text: every control stays inside its card, and the page doesn't scroll sideways.
    await choose(page, 'Text size', 'Extra large');
    const card = page.locator('.settings-card').first();
    await expect(card).toBeVisible();
    const clipped = await card.evaluate(el => {
      const box = el.getBoundingClientRect();
      // A switch's knob is drawn past its track on purpose; only its box must stay inside the card.
      return [...el.querySelectorAll('button, [role="radio"], input, label')]
        .filter(c => {
          if (c.getAttribute('role') === 'switch') {
            const b = c.getBoundingClientRect();
            return b.left < box.left - 1 || b.right > box.right + 1;
          }
          const b = c.getBoundingClientRect();
          return b.width > 0 && (b.left < box.left - 1 || b.right > box.right + 1 || c.scrollWidth > c.clientWidth + 1);
        })
        .map(c => (c.textContent || c.getAttribute('aria-label') || c.tagName).trim().slice(0, 40));
    });
    expect(clipped).toEqual([]);
    // A phone has no sidebar, so no switch for one.
    await expect(page.getByRole('switch', { name: 'Collapsed sidebar' })).toHaveCount(0);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

// A 1280 px window zoomed to 200% and 400% is 640 and 320 CSS pixels wide: the form reflows with nothing past its
// card, no sideways page scroll, and the accents still move by keyboard.
for (const width of [640, 320]) {
  test(`Appearance reflows at ${width} CSS px (a 1280 px window zoomed in)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/settings/appearance');
    const card = page.locator('.settings-card').first();
    await expect(card).toBeVisible();
    const outside = await card.evaluate(el => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll('button, [role="radio"], input')]
        .filter(c => {
          const b = c.getBoundingClientRect();
          return b.width > 0 && (b.left < box.left - 1 || b.right > box.right + 1);
        })
        .map(c => (c.textContent || c.getAttribute('aria-label') || c.tagName).trim().slice(0, 40));
    });
    expect(outside).toEqual([]);
    expect(await fitsWidth(page)).toBeTruthy();
    const accents = page.getByRole('radiogroup', { name: 'Accent colour', exact: true });
    const was = await accents.getByRole('radio', { checked: true }).getAttribute('aria-label');
    await accents.getByRole('radio', { checked: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(accents.getByRole('radio', { checked: true })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(accents.getByRole('radio', { checked: true })).toHaveAttribute('aria-label', was!);
  });
}

test('a new browser opens in olive from the first paint; a chosen accent stays', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  await page.evaluate(() => localStorage.removeItem('olvos-accent'));
  // Before the app starts, the early script has set it: no other colour first.
  await page.route('**/assets/*.js', route => route.abort());
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.accent)).toBe('olive');
  await page.unroute('**/assets/*.js');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'olive');
  await page.evaluate(() => localStorage.setItem('olvos-accent', 'signal'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'signal');
});

test('a region format changes how numbers and dates are written everywhere, and is remembered', async ({ page }) => {
  await page.goto('/#/settings/display');
  await page.getByRole('combobox', { name: 'Region format', exact: true }).click();
  await page.getByRole('option', { name: /German \(Germany\)|Deutsch \(Deutschland\)/ }).click();
  await expect(page.getByText(/1\.234\.567,89/)).toBeVisible();
  await page.goto('/#/overview');
  await expect(page.locator('.hero-value')).toContainText(/\d\.\d{3}/);
  await page.reload();
  await expect(page.locator('.hero-value')).toContainText(/\d\.\d{3}/);
});
