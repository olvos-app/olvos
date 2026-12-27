// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings in two panes: sections beside the open one, one pane at a time on a phone, and a search that brings the
// setting into view.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('finding a setting opens its section at that setting, and the search stays', async ({ page }) => {
  await page.goto('/#/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav.getByRole('button', { name: 'Appearance', exact: true })).toHaveAccessibleDescription(
    /Theme, accent colour/,
  );
  const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
  await search.fill('backup');
  await expect(nav.getByRole('button', { name: 'Data & backups', exact: true })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Appearance', exact: true })).toHaveCount(0);
  await search.press('Enter');
  await expect(page).toHaveURL(/#\/settings\/data$/);
  await expect(page.getByRole('heading', { name: 'Data & backups', exact: true, level: 1 })).toBeVisible();
  const found = page.locator('.setting-row.found');
  await expect(found).toContainText(/backup/i);
  await expect(found).toBeInViewport();
  const back = page.getByRole('button', { name: 'Back to Settings', exact: true });
  if (await back.isVisible()) {
    await expect(nav).toBeHidden();
    await back.click();
    await expect(page).toHaveURL(/#\/settings$/);
  } else {
    await expect(nav.getByRole('button', { name: 'Data & backups', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
  await expect(search).toHaveValue('backup');
  await page.goto('/#/settings/about');
  await expect(page.getByRole('heading', { name: 'About', exact: true, level: 1 })).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('wide, Settings opens on its first section beside the list; on a phone, on the list alone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/#/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Appearance', exact: true, level: 1 })).toBeVisible();
  await nav.getByRole('button', { name: 'Display', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Display', exact: true, level: 1 })).toBeVisible();
  await expect(nav).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings');
  await expect(nav).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Appearance', exact: true, level: 1 })).toBeHidden();
  await expect(nav.getByRole('button', { name: 'Appearance', exact: true })).not.toHaveAttribute(
    'aria-current',
    'page',
  );
});

test.describe('with motion on', () => {
  test.use({ reducedMotion: 'no-preference' });
  test('a section opens from a press anywhere on its row, its description included', async ({ page }) => {
    for (const [name, route] of [
      ['Display', 'display'],
      ['Data & backups', 'data'],
    ] as const) {
      await page.goto('/#/settings');
      const row = page
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('button', { name, exact: true });
      await row.scrollIntoViewIfNeeded();
      const box = (await row.boundingBox())!;
      // A real press and release near the row's lower edge, held a moment as a person would.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height - 6);
      await page.mouse.down();
      await page.waitForTimeout(120);
      await page.mouse.up();
      await expect(page).toHaveURL(new RegExp(`#/settings/${route}$`));
    }
  });
});

for (const width of [1280, 390]) {
  test(`a search lands on its setting in the section already open too, by Enter or a press, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
    const found = page.locator('.setting-row.found');
    const find = async (text: string, how: 'enter' | 'press') => {
      await search.fill(text);
      // Typing only narrows the list.
      await expect(found).toHaveCount(0);
      if (how === 'enter') await search.press('Enter');
      else await nav.getByRole('button', { name: 'Appearance', exact: true }).click();
      await expect(page).toHaveURL(/#\/settings\/appearance$/);
      await expect(found).toContainText(new RegExp(text, 'i'));
      await expect(found).toBeInViewport();
      expect(await found.evaluate(row => row.contains(document.activeElement))).toBe(true);
      const back = page.getByRole('button', { name: 'Back to Settings', exact: true });
      if (await back.isVisible()) await back.click();
      await expect(search).toHaveValue(text);
      await expect(found).toHaveCount(0);
    };
    await page.goto('/#/settings');
    await page.reload();
    await find('font', 'enter');
    await find('density', 'press');
    await find('font', 'press');
    await find('font', 'enter');
    // A section found by its keywords alone is landed on at its heading.
    await search.fill('theme dark');
    await search.press('Enter');
    await expect(page.getByRole('heading', { name: 'Appearance', exact: true, level: 1 })).toBeFocused();
  });
}

for (const width of [1280, 390]) {
  test(`a search lands on the choice it names, else on the choices, and Back returns to it, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement!;
        return `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent!.trim()}`;
      });
    for (const [words, lands] of [
      ['dark', 'BUTTON Dark'],
      ['theme', 'DIV Theme'],
      ['density', 'DIV Density'],
      // Several choices match (Simple and Advanced): the group, not the first of them.
      ['e', 'DIV Detail'],
      // Found by its keywords alone: the section's heading.
      ['theme dark', 'H1 Appearance'],
    ] as const) {
      // From another section on a wide screen; on a phone from the list, where the search is.
      await page.goto(width > 1000 ? '/#/settings/display' : '/#/settings');
      await page.reload();
      await search.fill(words);
      await search.press('Enter');
      await expect(page).toHaveURL(/#\/settings\/appearance$/);
      await expect.poll(focused).toBe(lands);
      await page.goBack();
      await expect(page).toHaveURL(width > 1000 ? /display$/ : /settings$/);
      await expect(search).toBeFocused();
      await expect(search).toHaveValue(words);
      // Nothing takes it away a moment later, and it stays with the person from here.
      await page.waitForTimeout(500);
      await expect(search).toBeFocused();
    }
    if (width > 1000) {
      await page.goto('/#/settings/display');
      await page.reload();
      // Moved on to the list of sections, then Back: the focus stays where the person put it.
      await search.fill('e');
      await search.press('Enter');
      await expect(page).toHaveURL(/appearance$/);
      const data = page
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('button', { name: 'Data & backups', exact: true });
      await data.focus();
      await page.goBack();
      await expect(page).toHaveURL(/display$/);
      await page.waitForTimeout(300);
      await expect(data).toBeFocused();
    }
  });
}

test('a search still looking for its setting gives way to Back, another section or new input', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
  const focused = () => page.evaluate(() => document.activeElement?.tagName ?? '');
  const follow = async () => {
    await page.goto('/#/settings/display');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Display', exact: true, level: 1 })).toBeVisible();
    // Matches the section by its keywords only, so it looks again a moment later and then takes the heading.
    await search.fill('theme dark');
    await search.press('Enter');
    await expect(page).toHaveURL(/#\/settings\/appearance$/);
  };
  // Left alone, it lands there.
  await follow();
  await expect(page.getByRole('heading', { name: 'Appearance', exact: true, level: 1 })).toBeFocused();
  await follow();
  await page.evaluate(() => history.back());
  await expect(page.getByRole('heading', { name: 'Display', exact: true, level: 1 })).toBeVisible();
  await page.waitForTimeout(700);
  expect(await focused()).not.toBe('H1');
  // Forward again is no new search.
  await page.evaluate(() => history.forward());
  await page.waitForTimeout(700);
  expect(await focused()).not.toBe('H1');
  // Typing on.
  await follow();
  await search.press('End');
  await search.pressSequentially('r');
  await page.waitForTimeout(700);
  await expect(search).toBeFocused();
  // A press elsewhere.
  await follow();
  await page.mouse.move(700, 600);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(700);
  expect(await focused()).not.toBe('H1');
});

test('settings beside the sidebar but too narrow for two panes keep a way back to the list', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.goto('/#/settings/appearance');
  const back = page.getByRole('button', { name: 'All settings', exact: true });
  await expect(back).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
  // Side by side the list is in view: no button. On a phone the bar has the way back.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/settings/appearance');
  await expect(page.getByRole('heading', { name: 'Appearance', level: 1 })).toBeVisible();
  await expect(back).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(back).toBeHidden();
});

test('the settings sections are grouped and searchable', async ({ page }) => {
  await page.goto('/#/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections', exact: true });
  for (const group of ['Preferences', 'Finance', 'Data', 'Connections', 'Privacy & security', 'About']) {
    await expect(nav.getByRole('heading', { name: group, exact: true })).toBeVisible();
  }
  const search = page.getByRole('searchbox', { name: 'Search settings', exact: true });
  await search.fill('two-factor');
  await expect(nav.getByRole('button')).toHaveCount(1);
  await expect(nav.getByRole('button', { name: 'Security', exact: true })).toHaveAccessibleDescription(/two-factor/);
  await search.fill('ntfy');
  await expect(nav.getByRole('button')).toHaveCount(1);
  await expect(nav.getByRole('button', { name: 'Alerts', exact: true })).toBeVisible();
  await search.fill('zzz');
  await expect(nav).toContainText('No setting matches');
});

test('About lists keyboard shortcuts only where there is a keyboard', async ({ page, isMobile }) => {
  await page.goto('/#/settings/about');
  const row = page.locator('.setting-row').filter({ hasText: 'Keyboard shortcuts' });
  if (isMobile) await expect(row).toBeHidden();
  else await expect(row).toBeVisible();
});
