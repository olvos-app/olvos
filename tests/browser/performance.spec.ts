// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The feel budget: a page is complete in its first frame, only the page cross-fade animates, and a page seen a
// moment ago comes back without asking the server. Motion is on here (the other suites turn it off).
import { expect, test } from './clock';

test.use({ reducedMotion: 'no-preference' });

test('pages appear complete, without entry animations, and revisits are served from memory', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  for (const name of ['Cash flow', 'Investments', 'Overview']) {
    await nav.getByRole('button', { name }).click();
    await page.waitForLoadState('networkidle');
  }

  for (const name of ['Cash flow', 'Investments', 'Overview']) {
    const requests: string[] = [];
    const listener = (r: { url(): string }) => r.url().includes('/api/') && requests.push(new URL(r.url()).pathname);
    page.on('request', listener);
    await nav.getByRole('button', { name }).click();
    const placeholders = await page.evaluate(
      () =>
        new Promise<number>(done =>
          requestAnimationFrame(() =>
            done(
              document.querySelectorAll('.content .loading-line, .content .loading-chart, .content .loading-shape')
                .length,
            ),
          ),
        ),
    );
    expect(placeholders, `${name} placeholders on a revisit`).toBe(0);
    const state = await page.evaluate(
      () =>
        new Promise<{ opacity: string; running: string[] }>(done =>
          setTimeout(() => {
            const first = document.querySelector('.content > *');
            const running = document
              .getAnimations()
              .filter(a => a.playState === 'running' && !(a as CSSTransition).transitionProperty)
              .map(a => (a as CSSAnimation).animationName ?? 'animation');
            done({ opacity: first ? getComputedStyle(first).opacity : '0', running });
          }, 80),
        ),
    );
    expect(state.opacity, `${name} first section`).toBe('1');
    // The browser's own cross-fade (named -ua-…) is the one animation allowed.
    expect(
      state.running.filter(animation => !/^-ua-/.test(animation) && !animation.includes('view-transition')),
      `${name} animations`,
    ).toEqual([]);
    await page.waitForTimeout(300);
    const later = () =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter(a => a.playState === 'running' && !(a as CSSTransition).transitionProperty)
          .map(a => (a as CSSAnimation).animationName ?? 'animation'),
      );
    expect(
      (await later()).filter(animation => !/^-ua-/.test(animation) && !animation.includes('view-transition')),
      `${name} animations after 300 ms`,
    ).toEqual([]);
    // The cross-fade can start late in a slow browser; it still ends.
    await expect.poll(later, { message: `${name} cross-fade ends`, timeout: 2000 }).toEqual([]);
    page.off('request', listener);
    // Every page was visited a moment ago: nothing to fetch again, except live sync status, which is always fresh.
    expect(
      requests.filter(path => path !== '/api/sources'),
      `${name} requests`,
    ).toEqual([]);
  }
});
