// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Pages: which are in the sidebar, in what order, and how the open one is marked.
import { expect, test } from './clock';

const DEFAULT = [
  'Overview',
  'Cash flow',
  'Accounts & assets',
  'Investments',
  'Planning',
  'Markets',
  'Tools',
  'Sources',
];

const MOVED = ['Overview', 'Cash flow', 'Accounts & assets', 'Planning', 'Markets', 'Tools', 'Sources'];

test('pages sit in groups, can be switched off and reordered within a group; the sidebar and the overview follow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/#/settings/display');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.locator('.nav-text')).toHaveText(DEFAULT);
  await expect(nav.getByRole('group')).toHaveText([/^Money/, /^Explore/]);
  await expect(nav.getByRole('group', { name: 'Explore', exact: true }).getByRole('button')).toHaveText([
    'Markets',
    'Tools',
  ]);
  const list = page.getByRole('list', { name: 'Money', exact: true });
  await expect(list.getByRole('listitem')).toHaveCount(4);
  await expect(list.getByRole('button', { name: 'Move Cash flow up' })).toBeDisabled();
  await expect(list.getByRole('button', { name: 'Move Planning down' })).toBeDisabled();
  // Within its group only: the first page of Explore has nowhere above to go.
  await expect(
    page.getByRole('list', { name: 'Explore', exact: true }).getByRole('button', { name: 'Move Markets up' }),
  ).toBeDisabled();
  await list.getByRole('button', { name: 'Move Planning up' }).click();
  await list.getByRole('switch', { name: 'Show Investments' }).click();
  await expect(nav.locator('.nav-text')).toHaveText(MOVED);
  await page.getByRole('combobox', { name: 'Start page', exact: true }).click();
  await expect(page.getByRole('option')).toHaveText(MOVED);
  await page.keyboard.press('Escape');

  await page.goto('/#/overview');
  await expect(page.locator('[data-widget="moneyFlow"]')).toBeVisible();
  await expect(page.locator('[data-widget="holdings"]')).toHaveCount(0);
  await expect(page.locator('[data-widget="change"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Customise', exact: true }).click();
  const toolbar = page.getByRole('toolbar', { name: 'Customise overview' });
  await expect(toolbar.getByRole('button', { name: 'Debts', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Largest holdings', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await page.reload();
  await expect(nav.locator('.nav-text')).toHaveText(MOVED);

  await page.goto('/#/settings/display');
  await list.getByRole('switch', { name: 'Show Investments' }).click();
  await list.getByRole('button', { name: 'Move Planning down' }).click();
  await expect(nav.locator('.nav-text')).toHaveText(DEFAULT);
  await page.goto('/#/overview');
  await expect(page.locator('[data-widget="change"]')).toBeVisible();
});

test('page choices saved under the former page names still open, hide and order the same pages', async ({
  page,
  otherBrowser,
}) => {
  // As a device on an older version saved them: pages named in English. No page is open meanwhile: a first visit saves
  // its own choices over these.
  await page.request.post('/api/preferences', {
    data: {
      values: {
        'olvos-start': 'Cash flow',
        'olvos-hidden-pages': 'Markets',
        'olvos-page-order': 'Tools|Planning|Investments|Markets|Cash flow|Accounts & assets',
      },
    },
  });
  const other = await otherBrowser({ viewport: { width: 1440, height: 1100 } });
  const fresh = await other.newPage();
  await fresh.goto('/');
  await expect(fresh.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await expect(fresh.getByRole('navigation', { name: 'Main navigation' }).locator('.nav-text')).toHaveText([
    'Overview',
    'Planning',
    'Investments',
    'Cash flow',
    'Accounts & assets',
    'Tools',
    'Sources',
  ]);
  await fresh.goto('/#/settings/display');
  await expect(fresh.getByRole('combobox', { name: 'Start page', exact: true })).toHaveText(/Cash flow/);
});

test('the current page in the sidebar is a tinted row, with no bar beside it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/cash-flow');
  const current = page.locator('.sidebar .nav-link[aria-current="page"]');
  await expect(current).toBeVisible();
  expect(await current.evaluate(node => getComputedStyle(node, '::before').content)).toBe('none');
});

test('a short window: every page and Settings can be reached in the sidebar, open or closed', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'phone', 'A phone has no sidebar.');
  for (const state of ['closed', 'open']) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/#/overview');
    const wanted = state === 'closed' ? 'Collapse sidebar' : 'Expand sidebar';
    const toggle = page.getByRole('button', { name: wanted, exact: true });
    if (await toggle.count()) await toggle.click();
    for (const height of [500, 620, 720]) {
      await page.setViewportSize({ width: 1280, height });
      for (const name of ['Tools', 'Sources', 'Settings']) {
        const link = page.locator('.sidebar .nav-link').filter({ hasText: new RegExp(`^${name}`) });
        await link.scrollIntoViewIfNeeded();
        // On top at its own middle, so nothing covers it and it isn't cut off.
        const seen = await link.evaluate(el => {
          const box = el.getBoundingClientRect();
          const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return !!at && el.contains(at) && box.top >= 0 && box.bottom <= innerHeight;
        });
        expect(seen, `${name}, ${state}, ${height}px`).toBe(true);
      }
      const bar = page.locator('.sidebar');
      expect(await bar.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
    // A laptop's height shows the closed bar whole, with nothing to scroll.
    if (state === 'closed') {
      await expect.poll(() => page.locator('.sidebar').evaluate(e => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
    }
  }
});
