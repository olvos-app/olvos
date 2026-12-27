// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone shell: an app bar that names the page once its heading has scrolled away and holds the way back, a tab
// bar on the bottom edge, headings and tabs that keep to one row.
import { expect, test } from './clock';
import { choose, moreTab } from './controls';
import { fitsWidth } from './setup';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test('the bar takes the page’s name when its heading scrolls away, and the tab bar sits on the bottom edge', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  const heading = page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 });
  await expect(heading).toBeVisible();
  const bar = page.locator('.topbar');
  const title = bar.locator('.bar-title');
  // The heading in the page is the real one: the bar's copy is for the eye only, and unseen while the heading shows.
  await expect(title).toHaveAttribute('aria-hidden', 'true');
  await expect(bar).not.toHaveClass(/titled/);
  await expect(bar.locator('.bar-brand')).toHaveCSS('opacity', '1');
  const top = (locator: ReturnType<typeof page.locator>) => locator.evaluate(node => node.getBoundingClientRect().top);
  expect(await top(heading)).toBeLessThan(await top(page.locator('.page-period')));
  await page.mouse.wheel(0, 600);
  await expect(bar).toHaveClass(/titled/);
  await expect(title).toHaveText('Cash flow');
  await expect(bar.locator('.bar-brand')).toHaveCSS('opacity', '0');
  await page.mouse.wheel(0, -600);
  await expect(bar).not.toHaveClass(/titled/);

  const tabs = page.getByRole('navigation', { name: 'Quick navigation' });
  const box = await tabs.boundingBox();
  // (A desktop engine at this width keeps a scrollbar's room: the bar spans what the page has.)
  const [wide, tall] = await page.evaluate(() => [document.documentElement.clientWidth, window.innerHeight]);
  expect([Math.round(box!.x), Math.round(box!.width), Math.round(box!.y + box!.height)]).toEqual([0, wide, tall]);
  await expect(tabs.getByRole('button', { name: 'Cash flow' })).toHaveAttribute('aria-current', 'page');
  // Hide amounts and search; the inbox, alerts and assistant are in More on a phone.
  await expect(bar.getByRole('button')).toHaveCount(2);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('the bar’s Back on a page opened from a link takes its place, so the phone’s Back never loops to it', async ({
  page,
}) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  await page.goto('/#/cash-flow/reports');
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Cash flow', exact: true }).click();
  await expect(page).toHaveURL(/#\/cash-flow$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/settings$/);
});

test('a page inside another has its way back in the bar; a page’s own tabs have none', async ({ page }) => {
  await page.goto('/#/cash-flow/reports');
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  await expect(page.locator('.topbar .bar-brand')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Cash flow', exact: true }).click();
  await expect(page).toHaveURL(/#\/cash-flow$/);
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);

  await page.goto('/#/settings/security');
  await page.getByRole('button', { name: 'Back to Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();

  // Planning's seven parts are one chooser on a phone, the part shown named in it, never a row running off the side.
  await page.goto('/#/planning');
  const parts = page.getByRole('combobox', { name: 'Planning', exact: true });
  await expect(page.locator('.plan-tabs .segmented')).toBeHidden();
  expect((await parts.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.goto('/#/planning/choices');
  await expect(parts).toHaveText('Choices');
  await expect(parts).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);
  expect(await fitsWidth(page)).toBeTruthy();
});

test('hiding amounts is one tap in the top bar on a phone; the More sheet lists the other pages', async ({ page }) => {
  await page.goto('/#/overview');
  const hide = page.locator('.topbar').getByRole('button', { name: 'Hide amounts', exact: true });
  await hide.click();
  const show = page.locator('.topbar').getByRole('button', { name: 'Show amounts', exact: true });
  await expect(show).toHaveAttribute('aria-pressed', 'true');
  await show.click();
  await expect(hide).toHaveAttribute('aria-pressed', 'false');
  await moreTab(page).click();
  const sheet = page.getByRole('dialog', { name: 'More', exact: true });
  // The tab bar's pages aren't listed again; the rest are.
  for (const tab of ['Overview', 'Cash flow', 'Investments']) {
    await expect(sheet.getByRole('button', { name: tab, exact: true })).toHaveCount(0);
  }
  await expect(sheet.getByRole('button', { name: 'Markets', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Hide amounts', exact: true })).toHaveCount(0);
  // The top bar keeps hiding amounts and search only; the inbox, alerts and assistant lead the sheet instead.
  const waiting = sheet.getByRole('group', { name: 'Waiting for a look' });
  for (const name of ['Inbox', 'Alerts', 'Assistant']) {
    await expect(waiting.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const actions = page.locator('.topbar-actions').getByRole('button').filter({ visible: true });
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toHaveAccessibleName(/amounts$/);
  await expect(actions.nth(1)).toHaveAccessibleName('Search');
});

test('a sheet from More opens only once More is gone; one stuck on its way out opens nothing over it', async ({
  page,
}) => {
  await page.goto('/#/overview');
  const more = moreTab(page);
  const inbox = page.getByRole('dialog', { name: /^Inbox/ });
  const pick = async () => {
    await more.click();
    const sheet = page.getByRole('dialog', { name: 'More', exact: true });
    await sheet.locator('h2').hover();
    await choose(sheet, 'Waiting for a look', /^Inbox/);
  };
  // A sheet stuck on its way out (here a stand-in left on the page): nothing opens over it, and More has the focus.
  await page.evaluate(() => {
    const stuck = document.createElement('div');
    stuck.className = 'dialog-backdrop stuck-sheet';
    // Out of the way of presses: only its being on the page matters here.
    stuck.style.display = 'none';
    document.body.append(stuck);
  });
  await pick();
  // Past the wait for it to go: nothing opened, and More has the focus to try again.
  await page.waitForTimeout(2000);
  await expect(inbox).toHaveCount(0);
  await expect(more).toBeFocused();
  // More pressed again while a handover waits: it is dropped, so the inbox never opens over the new sheet.
  await pick();
  await page.getByRole('dialog', { name: 'More', exact: true }).waitFor({ state: 'detached' });
  await more.click();
  await page.evaluate(() => document.querySelector('.stuck-sheet')?.remove());
  await page.waitForTimeout(1000);
  await expect(inbox).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'More', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  // Once nothing is in the way, the inbox opens, once.
  await pick();
  await expect(inbox).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(inbox).toHaveCount(0);
  await expect(more).toBeFocused();
});

// At the phone edge a classic scrollbar decides which side a window falls on, and opening More takes the scrollbar
// away: whatever the top bar hides when More is pressed, More offers.
for (const width of [600, 601, 610, 616]) {
  test(`the inbox and alerts are always in reach at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/overview');
    const more = moreTab(page);
    await expect(more).toBeVisible();
    await page.waitForTimeout(300);
    const bar = page.locator('.topbar-actions');
    const inBar = async (name: RegExp) => bar.getByRole('button', { name }).filter({ visible: true }).count();
    const missing: RegExp[] = [];
    for (const name of [/^Inbox/, /^Alerts/]) if (!(await inBar(name))) missing.push(name);
    await more.click();
    const sheet = page.getByRole('dialog', { name: 'More', exact: true });
    await expect(sheet).toBeVisible();
    const group = sheet.getByRole('group', { name: 'Waiting for a look' });
    for (const name of missing) await expect(group.getByRole('button', { name })).toBeVisible();
    // Never both: offered in More only when the top bar didn't show it.
    if (!missing.length) await expect(group).toHaveCount(0);
  });
}

test('Overview opens on the figure, what was kept and the next step, at every width', async ({ page }) => {
  await page.goto('/#/overview');
  const hero = page.getByRole('region', { name: 'Net worth' });
  // The figure waits for the day's rates, so it can arrive after the chart: each part is measured once it shows.
  // A part can be drawn again as its figures arrive, between being seen and being measured: measure until it holds.
  const top = async (selector: string) => {
    let y = 0;
    await expect(async () => {
      const box = await hero.locator(selector).boundingBox();
      expect(box).not.toBeNull();
      y = box!.y;
    }).toPass();
    return y;
  };
  await expect(hero.locator('.hero-chart')).toBeVisible();
  expect(await top('.hero-value')).toBeLessThan(await top('.kept-line'));
  expect(await top('.kept-line')).toBeLessThan(await top('.next-step'));
  expect(await top('.next-step')).toBeLessThan(await top('.hero-graph'));
  expect(await top('.hero-graph')).toBeLessThan(await top('.hero-parts'));
  // The figure, what was kept and the next step's button are all on the first screen, above the tab bar.
  const action = hero.locator('.next-step-actions button').first();
  await expect(action).toBeVisible();
  await expect(async () => {
    const [button, bar] = await Promise.all([action.boundingBox(), page.locator('.mobile-nav').boundingBox()]);
    expect(button!.y + button!.height).toBeLessThanOrEqual(bar!.y);
  }).toPass();
  expect(await fitsWidth(page)).toBeTruthy();
  const inside = async () => {
    const [panel, value] = await Promise.all([
      hero.locator('.hero-summary').boundingBox(),
      hero.locator('.kept-line-value').boundingBox(),
    ]);
    expect(value!.x + value!.width).toBeLessThanOrEqual(panel!.x + panel!.width);
  };
  await inside();

  await page.setViewportSize({ width: 1280, height: 900 });
  // The chart settles into its wider box over a frame or two after the resize: measure once it has.
  await expect(async () => {
    const panel = (await hero.locator('.hero-summary').boundingBox())!;
    const next = (await hero.locator('.next-step').boundingBox())!;
    const graph = (await hero.locator('.hero-graph').boundingBox())!;
    const parts = (await hero.locator('.hero-parts').boundingBox())!;
    expect(next.x).toBeGreaterThan(panel.x + panel.width);
    expect(Math.abs(next.y - panel.y)).toBeLessThanOrEqual(1);
    expect(graph.y).toBeGreaterThanOrEqual(panel.y + panel.height - 1);
    expect(parts.x).toBeGreaterThan(graph.x + graph.width);
  }).toPass();
  await inside();
});

// 375px stands for a 390px window with a classic 15px scrollbar.
for (const [language, width] of [
  ['en', 390],
  ['de', 390],
  ['de', 375],
] as const) {
  test(`Overview's heading keeps its title and controls on one row in ${language} at ${width}px`, async ({ page }) => {
    if (language === 'de') await page.addInitScript(() => localStorage.setItem('olvos-language', 'de'));
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#/overview');
    const head = page.locator('.overview-head');
    const title = head.getByRole('heading', { level: 1 });
    await expect(title).toHaveText(language === 'de' ? 'Übersicht' : 'Overview');
    const actions = head.locator('.page-actions');
    await expect(actions.locator('.page-views .select-trigger')).toBeVisible();
    const row = await head.evaluate(node => {
      const centre = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.top + box.height / 2;
      };
      const controls = [...node.querySelectorAll('.page-actions button')].filter(el => el.getClientRects().length);
      const bar = node.querySelector('.page-actions')!;
      return {
        offset: Math.max(...controls.map(el => Math.abs(centre(el) - centre(node.querySelector('h1')!)))),
        hidden: bar.scrollWidth - bar.clientWidth,
        right: Math.max(...controls.map(el => el.getBoundingClientRect().right)),
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    // One centre line for the title and every control, none cut off or off screen.
    expect(row.offset).toBeLessThanOrEqual(2);
    expect(row.hidden).toBe(0);
    expect(row.right).toBeLessThanOrEqual(width - 16);
    expect(row.page).toBe(0);
  });
}

test('pressing the tab you are on goes back to the top, and the browser’s bar takes the page’s colour', async ({
  page,
}) => {
  await page.goto('/#/cash-flow');
  await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
  await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
  const tabs = page.getByRole('navigation', { name: 'Quick navigation' });
  await tabs.getByRole('button', { name: 'Cash flow' }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page).toHaveURL(/#\/cash-flow$/);

  const colours = () =>
    page.evaluate(() => ({
      bar: [...document.querySelectorAll('meta[name="theme-color"]')].map(meta => meta.getAttribute('content')),
      page: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
    }));
  const light = await colours();
  expect(light.bar.length).toBeGreaterThan(0);
  expect(light.bar.every(colour => colour === light.page)).toBeTruthy();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await colours()).page).not.toBe(light.page);
  await expect
    .poll(async () => {
      const now = await colours();
      return now.bar.every(colour => colour === now.page);
    })
    .toBe(true);
  const dark = await colours();
  expect(dark.bar.every(colour => colour === dark.page)).toBeTruthy();
  expect(await page.evaluate(() => document.querySelector('meta[name="viewport"]')?.getAttribute('content'))).toContain(
    'viewport-fit=cover',
  );
});

test('a sheet is put away by pulling it down by its heading; a short pull lets it settle back', async ({ page }) => {
  await page.goto('/#/overview');
  await moreTab(page).click();
  const sheet = page.getByRole('dialog', { name: 'More', exact: true });
  await expect(sheet).toBeVisible();
  // A finger on the heading, moved down and lifted (touch pointer events, as a phone sends them).
  const pull = (by: number) =>
    sheet.locator('.dialog-heading').evaluate((heading, distance) => {
      const box = heading.getBoundingClientRect();
      const at = (type: string, y: number) =>
        heading.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 7,
            pointerType: 'touch',
            clientX: box.left + 40,
            clientY: box.top + 20 + y,
          }),
        );
      at('pointerdown', 0);
      at('pointermove', distance / 2);
      at('pointermove', distance);
      at('pointerup', distance);
    }, by);
  await pull(40);
  await expect(sheet).toBeVisible();
  expect(await sheet.evaluate(node => (node as HTMLElement).style.transform)).toBe('');
  // Past the point of closing, the sheet is back in its place before it is asked to close: one that declines (a save
  // still running) is never left half off the screen.
  expect(
    await sheet.locator('.dialog-heading').evaluate(heading => {
      const box = heading.getBoundingClientRect();
      const at = (type: string, y: number) =>
        heading.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 9,
            pointerType: 'touch',
            clientX: box.left + 40,
            clientY: box.top + 20 + y,
          }),
        );
      at('pointerdown', 0);
      at('pointermove', 160);
      const moved = (heading.parentElement as HTMLElement).style.transform;
      at('pointercancel', 160);
      return [moved, (heading.parentElement as HTMLElement).style.transform];
    }),
  ).toEqual(['translateY(160px)', '']);
  await pull(160);
  await expect(sheet).toHaveCount(0);
  await moreTab(page).click();
  await sheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(sheet).toHaveCount(0);
});

test('Back from a settings section returns to the list, as the bar’s back arrow does', async ({ page }) => {
  await page.goto('/#/settings');
  const list = page.getByRole('heading', { name: 'Settings', exact: true, level: 1 });
  await expect(list).toBeVisible();
  await page.getByRole('button', { name: /^Display\b/ }).click();
  await expect(page.getByRole('button', { name: 'Back to Settings', exact: true })).toBeVisible();
  await page.goBack();
  await expect(list).toBeVisible();
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);
});

test.describe('on Android', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 16; Pixel 10 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
  });
  test('the whole window cross-fades between pages, not only the page part', async ({ page }) => {
    await page.goto('/#/cash-flow');
    await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-fade', 'window');
    const named = await page.locator('.content').evaluate(node => getComputedStyle(node).viewTransitionName);
    expect(named).toBe('none');
  });
});

test.describe('on an iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  test('only the page part cross-fades between pages', async ({ page }) => {
    await page.goto('/#/cash-flow');
    await expect(page.getByRole('heading', { name: 'Cash flow', exact: true, level: 1 })).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-fade', /./);
    const named = await page.locator('.content').evaluate(node => getComputedStyle(node).viewTransitionName);
    expect(named).toBe('page');
  });
});

test('a phone held sideways keeps the short top bar, with the period on the page and the rest in More', async ({
  page,
}) => {
  await page.setViewportSize({ width: 915, height: 412 });
  await page.goto('/#/overview');
  test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'a touch screen only');
  const bar = page.locator('.topbar-actions');
  await expect(bar.getByRole('button', { name: 'Hide amounts' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Search' })).toBeVisible();
  await expect(bar.locator('.hide-sm').first()).toBeHidden();
  await expect(page.locator('.page-period')).toBeVisible();
  // The page starts within the first screen's top third, not under a tall bar.
  const heading = await page.locator('main h1').first().boundingBox();
  expect(heading!.y).toBeLessThan(412 / 3);
  await page.getByRole('button', { name: /^More pages/ }).click();
  const more = page.getByRole('dialog');
  await expect(more.getByRole('group', { name: 'Waiting for a look' })).toBeVisible();
  expect(await fitsWidth(page)).toBeTruthy();
});

test('on a phone held sideways a dialog rises as a sheet from the bottom, at a readable width', async ({ page }) => {
  await page.setViewportSize({ width: 915, height: 412 });
  await page.goto('/#/overview');
  test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'a touch screen only');
  await page.getByRole('button', { name: /what makes up your net worth$/i }).click();
  const sheet = page.getByRole('dialog', { name: 'What makes up your net worth' });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(400);
  const box = (await sheet.boundingBox())!;
  expect(Math.abs(box.y + box.height - 412)).toBeLessThan(1.5);
  expect(box.width).toBeLessThanOrEqual(640);
  expect(Math.abs(box.x + box.width / 2 - 915 / 2)).toBeLessThan(2);
});
