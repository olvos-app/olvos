// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Security lists where you're signed in and signs another device out. The test server has sign-in off, so
// the sign-in state and the list are stood in for here; the server's side is covered in tests/server/access/appsession.test.mjs.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

for (const width of [1280, 390]) {
  test(`where you’re signed in is listed at ${width}px, and another device can be signed out`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let sessions = [
      {
        id: 'a'.repeat(24),
        device: 'Firefox on macOS',
        app: false,
        createdAt: '2026-10-01T08:00:00.000Z',
        usedAt: '2026-10-18T09:00:00.000Z',
        current: true,
      },
      {
        id: 'b'.repeat(24),
        device: 'Sample phone',
        app: true,
        createdAt: '2026-09-12T08:00:00.000Z',
        usedAt: '2026-10-17T19:00:00.000Z',
        current: false,
      },
      {
        id: 'c'.repeat(24),
        device: null,
        app: false,
        createdAt: '2026-10-05T08:00:00.000Z',
        usedAt: '2026-10-06T19:00:00.000Z',
        current: false,
      },
    ];
    await page.route('**/api/auth/status', route =>
      route.fulfill({
        json: { enabled: true, apiLevel: 1, twoFactor: false, password: true, oidc: null, signedIn: true, step: null },
      }),
    );
    await page.route('**/api/auth/sessions', route => route.fulfill({ json: { sessions } }));
    let revoked = '';
    await page.route('**/api/auth/sessions/revoke', route => {
      revoked = route.request().postDataJSON().id;
      sessions = sessions.filter(s => s.id !== revoked);
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto('/#/settings/security');
    const list = page.getByRole('group', { name: 'Where you’re signed in' });
    await expect(list.getByText('Firefox on macOS')).toBeVisible();
    await expect(list.getByText('This device')).toHaveCount(1);
    await expect(list.getByText('Sample phone (phone app)')).toBeVisible();
    await expect(list.getByText('A browser', { exact: true })).toBeVisible();
    await expect(list.getByText('Last used Oct 17, 2026, signed in Sep 12, 2026')).toBeVisible();
    // This device has no button of its own here: signing out is below.
    await expect(list.getByRole('button')).toHaveCount(2);
    await list.getByRole('button', { name: 'Sign out Sample phone', exact: true }).click();
    await expect(list.getByText('Sample phone (phone app)')).toHaveCount(0);
    expect(revoked).toBe('b'.repeat(24));
    await expect(list.getByRole('button')).toHaveCount(1);
    expect(await fitsWidth(page)).toBeTruthy();
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the sign-in field stands out from what is behind it in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/auth/status', route =>
      route.fulfill({
        json: { enabled: true, apiLevel: 1, twoFactor: false, password: true, oidc: null, signedIn: false, step: null },
      }),
    );
    await page.goto('/#/overview');
    const field = page.locator('.auth-card input[name="password"]');
    await expect(field).toBeVisible();
    // At rest (focused, a field takes the card's colour and a ring instead).
    await field.blur();
    // A field is a tint of what it sits on, never the same colour, so it stays visible on a dark screen. On a phone
    // the sign-in fills the screen and the card is see-through: what shows behind the field is the screen's colour.
    const [own, behind] = await field.evaluate(node => {
      const clear = (colour: string) => colour === 'transparent' || /rgba\(.*,\s*0\)$/.test(colour);
      let under = node.parentElement;
      while (under && clear(getComputedStyle(under).backgroundColor)) under = under.parentElement;
      return [getComputedStyle(node).backgroundColor, under ? getComputedStyle(under).backgroundColor : ''];
    });
    expect(behind).not.toBe('');
    expect(own).not.toBe(behind);
  });
}
