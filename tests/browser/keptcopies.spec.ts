// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a browser keeps for one person (planning figures, choices, lookups) is never shown to, or saved for, the next
// one. A server of its own with sign-in on.

import { expect, type Page, type Request, test } from './clock';
import { openInputs } from './controls';
import { addPerson, ownServer } from './ownserver';

const ADMIN = 'synthetic horse battery';
// One member per test, so each starts with nothing saved on the server.
const MEMBERS = ['Sam', 'Kim', 'Lee', 'Max', 'Ari', 'Jo', 'Ren'] as const;
const phrase = (name: string) => `synthetic phrase for ${name.toLowerCase()}`;
let base = '';
let stop = () => {};

test.beforeAll(async ({ playwright }) => {
  const own = await ownServer({ OLVOS_PASSWORD: ADMIN });
  ({ base, stop } = own);
  const store = own.store;
  const admin = await playwright.request.newContext({ baseURL: base });
  await admin.post('/api/auth/login', { data: { password: ADMIN } });
  for (const name of MEMBERS) await addPerson(admin, name, phrase(name));
  await admin.dispose();
  store.save({
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'cash',
        name: 'Synthetic current',
        kind: 'Cash',
        institution: 'Synthetic bank',
        currency: 'EUR',
        amount: '1000.00',
        fx: '1',
        asOf: '2026-10-20',
        fxDate: '2026-10-20',
      },
    ],
    transactions: [],
  });
});
test.afterAll(() => stop());
test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

async function signIn(page: Page, password: string) {
  await page.locator('input[type="password"]').fill(password);
  await page.locator('input[type="password"]').press('Enter');
  await expect(page.locator('.shell')).toBeVisible();
}
/** Signs in on the planning page and waits until that person's saved copy has been read and shown, so typing
 * afterwards isn't joined by the copy arriving mid-fill. */
async function signInReady(page: Page, password: string) {
  const read = page.waitForResponse(
    response => response.url().endsWith('/api/planning/profile') && response.request().method() === 'GET',
  );
  await signIn(page, password);
  const response = await read;
  // The whole answer, and a good one: headers alone arrive before the copy can be applied.
  await response.finished();
  expect(response.ok()).toBeTruthy();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}
/** Signed out (and in again, maybe as someone else) without this page finding out by itself. */
async function become(page: Page, password: string | null) {
  await page.evaluate(async password => {
    const send = (path: string, body: object) =>
      fetch(`/api/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    await send('logout', {});
    if (password) await send('login', { password });
  }, password);
}
const kept = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n'),
  );
const start = (page: Page) => page.getByRole('textbox', { name: /Starting amount/ });
/** Every request body the page sends, to look for what it must never send. */
function sent(page: Page) {
  const bodies: string[] = [];
  page.on('request', (request: Request) => {
    if (request.url().includes('/api/')) bodies.push(request.postData() ?? '');
  });
  return bodies;
}
/** The planning page has read the server's copy and settled. */
async function planning(page: Page) {
  await page.goto(`${base}/#/planning/growth`);
  await openInputs(page);
  await expect(start(page)).toBeVisible();
}
const serverCopy = async (page: Page) => ({
  planning: JSON.stringify((await (await page.request.get(`${base}/api/planning/profile`)).json()).values ?? {}),
  preferences: JSON.stringify((await (await page.request.get(`${base}/api/preferences`)).json()).values ?? {}),
});
/** Olvos's own Sign out, in Settings, Security (the sidebar has one too). */
async function signOut(page: Page) {
  await page.goto(`${base}/#/settings/security`);
  await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('input[type="password"]')).toBeVisible();
}
/** The saved choices were read for whoever is signed in. */
const settled = (page: Page) =>
  expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-seen'))).toBe('1');

test('after signing out, the next person neither sees nor saves the planning figures', async ({ page }) => {
  await page.goto(`${base}/#/planning/growth`);
  await signInReady(page, ADMIN);
  await openInputs(page);
  await start(page).fill('424242');
  await expect.poll(async () => (await serverCopy(page)).planning).toContain('424242');
  expect(await kept(page)).toContain('424242');
  await signOut(page);

  const bodies = sent(page);
  await signIn(page, phrase('Sam'));
  await planning(page);
  await settled(page);
  await expect(start(page)).not.toHaveValue('424242');
  expect(await kept(page)).not.toContain('424242');
  expect(JSON.stringify(await serverCopy(page))).not.toContain('424242');
  expect(bodies.join('\n')).not.toContain('424242');
});

test('a session ended elsewhere: the next person never sees the last one’s planning figures or choices', async ({
  page,
}) => {
  await page.goto(`${base}/#/planning/growth`);
  await signInReady(page, ADMIN);
  await openInputs(page);
  await start(page).fill('515151');
  await expect.poll(async () => (await serverCopy(page)).planning).toContain('515151');
  // A choice the server never got: it waits in this browser to be sent at the next opening.
  await page.route('**/api/preferences', route =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await page.goto(`${base}/#/settings/appearance`);
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-unsaved'))).toBe('olvos-density');
  await page.waitForTimeout(800);
  await page.unroute('**/api/preferences');

  await become(page, null);
  await page.reload();
  const bodies = sent(page);
  await signIn(page, phrase('Kim'));
  await planning(page);
  await settled(page);
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
  await expect(start(page)).not.toHaveValue('515151');
  expect(await kept(page)).not.toMatch(/515151|olvos-density=compact/);
  expect(JSON.stringify(await serverCopy(page))).not.toMatch(/515151|compact/);
  expect(bodies.join('\n')).not.toMatch(/515151|compact/);
});

test('the last person’s language is not the next one’s', async ({ page }) => {
  await page.goto(`${base}/#/overview`);
  await signIn(page, ADMIN);
  await settled(page);
  await page.evaluate(() => localStorage.setItem('olvos-language', 'de'));
  await become(page, phrase('Lee'));
  await page.reload();
  await expect(page.locator('.shell')).toBeVisible();
  await settled(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect((await serverCopy(page)).preferences).not.toContain('"de"');
});

test('a copy kept before copies were named is removed unread and never sent', async ({ page }) => {
  await page.goto(`${base}/#/overview`);
  await expect(page.locator('input[type="password"]')).toBeVisible();
  // What an earlier version left in this browser: no one's name on it.
  await page.evaluate(() => {
    localStorage.setItem('olvos-planning', JSON.stringify({ start: 616161, monthly: 616161 }));
    localStorage.setItem('olvos-density', 'compact');
    localStorage.setItem('olvos-preferences-unsaved', '1');
    localStorage.setItem('olvos-preferences-seen', '1');
  });
  const bodies = sent(page);
  await signIn(page, phrase('Max'));
  await planning(page);
  await settled(page);
  await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
  await expect(start(page)).not.toHaveValue(/616/);
  expect(await page.getByRole('main').innerText()).not.toMatch(/616[^\d]?161/);
  expect(await kept(page)).not.toMatch(/616161|olvos-density=compact/);
  expect(JSON.stringify(await serverCopy(page))).not.toMatch(/616161|compact/);
  expect(bodies.join('\n')).not.toMatch(/616161|compact/);
});

test('a tab still open for the last person neither writes nor sends anything for the next person', async ({
  page,
  context,
}) => {
  await page.goto(`${base}/#/planning/growth`);
  await signIn(page, ADMIN);
  await openInputs(page);
  await expect(start(page)).toBeVisible();
  // This tab never hears who signs in next.
  await page.route('**/api/auth/status', route => route.abort());
  await context.request.post(`${base}/api/auth/logout`, { data: {}, headers: { origin: base } });
  const other = await context.newPage();
  await other.goto(`${base}/#/overview`);
  await signIn(other, phrase('Ari'));
  await settled(other);
  const bodies = sent(page);
  await start(page).fill('737373');
  await page.waitForTimeout(800);
  // Leaving the page sends what is pending, but not from here.
  await page.close({ runBeforeUnload: true });
  expect(bodies.join('\n')).not.toContain('737373');
  expect(await kept(other)).not.toContain('737373');
  await planning(other);
  await expect(start(other)).not.toHaveValue('737373');
  expect(JSON.stringify(await serverCopy(other))).not.toContain('737373');
});

test('the same person keeps their copy across reloads and signing in again', async ({ page }) => {
  await page.goto(`${base}/#/planning/growth`);
  await signInReady(page, ADMIN);
  await openInputs(page);
  await start(page).fill('828282');
  await expect.poll(async () => (await serverCopy(page)).planning).toContain('828282');
  await page.route('**/api/preferences', route =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await page.goto(`${base}/#/settings/appearance`);
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('olvos-preferences-unsaved'))).toBe('olvos-density');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('.shell')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  expect(await kept(page)).toContain('828282');
  expect(await kept(page)).toContain('olvos-preferences-unsaved=olvos-density');
  await page.unroute('**/api/preferences');

  // The session ends elsewhere; the same person signs in again on this page.
  await become(page, null);
  await page.evaluate(() => window.dispatchEvent(new Event('olvos:signed-out')));
  await signIn(page, ADMIN);
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  // The choice that waited here is sent for them, as before.
  await expect.poll(async () => (await serverCopy(page)).preferences).toContain('compact');
  expect(await kept(page)).toContain('828282');
  await planning(page);
  await expect(start(page)).toHaveValue('828282');
  // Back to how the next test expects it.
  await page.goto(`${base}/#/settings/appearance`);
  await page.getByRole('button', { name: 'Comfortable', exact: true }).click();
  await expect.poll(async () => (await serverCopy(page)).preferences).toContain('comfortable');
});

test('Sign out leaves nothing of the person in the browser; signing back in brings their saved copy', async ({
  page,
}) => {
  await page.goto(`${base}/#/planning/growth`);
  await signInReady(page, ADMIN);
  await openInputs(page);
  await start(page).fill('858585');
  await expect.poll(async () => (await serverCopy(page)).planning).toContain('858585');
  expect(await kept(page)).toContain('858585');
  await signOut(page);
  // Planning figures, choices and whose they were: all gone from the browser.
  expect(await kept(page)).not.toContain('858585');
  expect(await page.evaluate(() => localStorage.getItem('olvos:kept-for'))).toBeNull();
  await signIn(page, ADMIN);
  await planning(page);
  await expect(start(page)).toHaveValue('858585');
});

test('two tabs of the same person share their copy as before', async ({ page, context }) => {
  await page.goto(`${base}/#/planning/growth`);
  await signIn(page, ADMIN);
  await openInputs(page);
  const other = await context.newPage();
  await planning(other);
  await start(other).fill('939393');
  await expect.poll(async () => (await serverCopy(page)).planning).toContain('939393');
  await page.goto(`${base}/#/settings/appearance`);
  await page.getByRole('button', { name: 'Comfortable', exact: true }).click();
  await expect.poll(async () => (await serverCopy(page)).preferences).toContain('comfortable');
  await other.reload();
  await expect(other.locator('html')).toHaveAttribute('data-density', 'comfortable');
  await openInputs(other);
  await expect(start(other)).toHaveValue('939393');
  await page.reload();
  await planning(page);
  await expect(start(page)).toHaveValue('939393');
  expect(await kept(page)).toContain('939393');
  expect(await kept(other)).toContain('olvos-density=comfortable');
});

/** Assets looked up on Markets, as the page keeps them. Synthetic listings. */
const lookups = (symbol: string) =>
  JSON.stringify([{ symbol, name: `Synthetic ${symbol}`, kind: 'Stock', exchange: null }]);
const recentLookups = (page: Page) => page.getByRole('group', { name: 'Recent lookups' });

test('after signing out, the next person never sees the last one’s recent lookups', async ({ page }) => {
  await page.goto(`${base}/#/overview`);
  await signIn(page, ADMIN);
  await settled(page);
  await page.evaluate(list => localStorage.setItem('olvos-markets-recent', list), lookups('SYNTHA'));
  await page.goto(`${base}/#/markets`);
  await expect(recentLookups(page).getByRole('button', { name: 'SYNTHA', exact: true })).toBeVisible();
  await signOut(page);
  expect(await kept(page)).not.toContain('SYNTHA');

  await signIn(page, phrase('Jo'));
  await settled(page);
  await page.goto(`${base}/#/markets`);
  await expect(page.getByRole('heading', { name: 'Markets', exact: true })).toBeVisible();
  await expect(recentLookups(page)).toHaveCount(0);
  expect(await kept(page)).not.toContain('SYNTHA');
});

test('copies not yet known to be the next person’s are never read: recent lookups, chart choices, detail level', async ({
  page,
}) => {
  await page.goto(`${base}/#/overview`);
  await signIn(page, ADMIN);
  await settled(page);
  await page.evaluate(list => {
    localStorage.setItem('olvos-markets-recent', list);
    localStorage.setItem('olvos-pro-studies', JSON.stringify(['RSI']));
    localStorage.setItem('olvos-pro-periods', JSON.stringify({ RSI: [7, 14, 21] }));
    localStorage.setItem('olvos-detail', 'advanced');
  }, lookups('SYNTHB'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Customise', exact: true })).toBeVisible();

  // The next person signs in, and the server can't be asked again who that is: the copies stay, unread.
  await become(page, phrase('Ren'));
  let asked = 0;
  await page.route('**/api/auth/status', route => (++asked === 1 ? route.fallback() : route.abort()));
  const bodies = sent(page);
  await page.reload();
  await expect(page.locator('.shell')).toBeVisible();
  await expect.poll(() => asked).toBeGreaterThan(1);
  expect(await kept(page)).toContain('SYNTHB');
  await page.goto(`${base}/#/settings/appearance`);
  await expect(
    page.getByRole('group', { name: 'Detail', exact: true }).last().getByRole('button', { name: 'Simple' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.goto(`${base}/#/markets`);
  await expect(page.getByRole('heading', { name: 'Markets', exact: true })).toBeVisible();
  await expect(recentLookups(page)).toHaveCount(0);
  expect(bodies.join('\n')).not.toMatch(/SYNTHB|RSI|advanced/);
  await page.unroute('**/api/auth/status');
});

test('a backup carries this browser’s own choices only, never a person’s copies', async ({ page }) => {
  await page.goto(`${base}/#/overview`);
  await signIn(page, ADMIN);
  await settled(page);
  await page.evaluate(list => {
    localStorage.setItem('olvos-markets-recent', list);
    localStorage.setItem('olvos-pro-studies', JSON.stringify(['RSI']));
    localStorage.setItem('olvos-planning', JSON.stringify({ start: 949494 }));
    localStorage.setItem('olvos-page-layouts', '{}');
  }, lookups('SYNTHC'));
  let preferences: Record<string, string> | null = null;
  await page.route('**/api/backups/export', route => {
    preferences = route.request().postDataJSON().preferences;
    return route.abort();
  });
  await page.goto(`${base}/#/settings/data`);
  const backups = page.getByRole('region', { name: 'Backups & recovery', exact: true });
  const password = 'synthetic backup phrase';
  await backups.getByLabel('Backup password', { exact: true }).fill(password);
  await backups.getByLabel('Confirm backup password', { exact: true }).fill(password);
  await backups.getByRole('button', { name: 'Download complete backup', exact: true }).click();
  await expect.poll(() => preferences).not.toBeNull();
  const keys = Object.keys(preferences ?? {});
  expect(keys).toContain('olvos-page-layouts');
  expect(keys.every(key => key.startsWith('olvos-'))).toBe(true);
  for (const key of ['olvos-markets-recent', 'olvos-pro-studies', 'olvos-planning', 'olvos-detail', 'olvos-density']) {
    expect(keys).not.toContain(key);
  }
  expect(JSON.stringify(preferences)).not.toMatch(/SYNTHC|949494/);
  await page.unroute('**/api/backups/export');
});
