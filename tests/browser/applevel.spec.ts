// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The phone app and its server must speak the same API level: checked on every look at the sign-in state, not only
// when the server was first named, and the one to update is said before anything can be saved. The phone app's own
// build, served here with the server's answers stood in for.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';

import { expect, type Page, test } from './clock';

const APP = 'http://phone-app.test';
const SERVER = 'https://olvos.example.test';
let dir = '';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

// Built beside the run: blocking the worker for seconds unsettles later WebKit pages.
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = mkdtempSync(join(tmpdir(), 'olvos-phone-app-'));
  await promisify(execFile)('npx', ['vite', 'build', '--outDir', dir, '--logLevel', 'error'], {
    env: { ...process.env, VITE_APP: '1' },
  });
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The app with a server already named; its status says `level`, and a signed-in person. */
async function open(page: Page, levels: number[], named = true) {
  const asked: string[] = [];
  await page.route(`${APP}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    const file = join(dir, path === '/' ? 'index.html' : path);
    try {
      return route.fulfill({
        body: readFileSync(file),
        contentType: TYPES[extname(file)] ?? 'application/octet-stream',
      });
    } catch {
      return route.fulfill({ status: 404, body: '' });
    }
  });
  let looks = 0;
  await page.route(`${SERVER}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    asked.push(`${route.request().method()} ${path}`);
    if (path === '/api/auth/status') {
      const apiLevel = levels[Math.min(looks++, levels.length - 1)];
      return route.fulfill({
        json: { enabled: true, apiLevel, signedIn: false, step: 'password', password: true, oidc: null },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  if (named) await page.addInitScript(server => localStorage.setItem('phone-app:server', server), SERVER);
  await page.goto(`${APP}/`);
  return asked;
}

for (const [level, words] of [
  [1, 'That server runs an older Olvos, or isn’t one. Update the server, then try again.'],
  [3, 'That server is newer than this app. Update the app, then try again.'],
] as const) {
  test(`a server already named that speaks level ${level} says which to update, and offers nothing else`, async ({
    page,
  }) => {
    const asked = await open(page, [level, 2]);
    await expect(page.getByRole('alert')).toHaveText(words);
    await expect(page.getByLabel('Password')).toHaveCount(0);
    expect(asked.filter(a => !a.endsWith('/api/auth/status'))).toEqual([]);
    // Updated meanwhile: the next look lets it in.
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByLabel('Password')).toBeVisible();
  });
}

test('the same level goes straight to signing in', async ({ page }) => {
  await open(page, [2]);
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a server named for the first time that speaks an older level is refused too', async ({ page }) => {
  await open(page, [1, 3, 2], false);
  await page.getByLabel('Server address').fill(SERVER);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'That server runs an older Olvos, or isn’t one. Update the server, then try again.',
  );
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'That server is newer than this app. Update the app, then try again.',
  );
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('a server that takes the connection but never answers is given up on, with a way to stop waiting', async ({
  page,
}) => {
  await page.clock.install();
  await open(page, [2], false);
  let looks = 0;
  // The first two looks never answer; the third goes through.
  await page.route(`${SERVER}/api/auth/status`, route => (++looks <= 2 ? undefined : route.fallback()));
  const connect = page.getByRole('button', { name: 'Connect', exact: true });
  const address = page.getByLabel('Server address');
  await address.fill(SERVER);
  await connect.click();
  await expect(page.getByRole('button', { name: 'Connecting…', exact: true })).toBeDisabled();
  // Stopped by hand: the address is back to be corrected, with nothing said.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(connect).toBeEnabled();
  await expect(address).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Left waiting: it says so after 12 seconds.
  await connect.click();
  await page.clock.fastForward(11_000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.clock.fastForward(1_500);
  await expect(page.getByRole('alert')).toHaveText(
    'That address didn’t answer in time. Check it, and that this phone can reach your server.',
  );
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  await connect.click();
  await expect(page.getByLabel('Password')).toBeVisible();
});

/** The Android shell's answer about a server on a local network, in place of the plugin. */
const shell = (page: Page, blocked: boolean) =>
  page.addInitScript(said => {
    const asked: unknown[] = [];
    Object.assign(window, {
      asked,
      Capacitor: {
        nativePromise: (plugin: string, _method: string, options: unknown) => {
          if (plugin !== 'LocalNetwork') return Promise.reject(Error('no plugin'));
          asked.push(options);
          return Promise.resolve({ blocked: said });
        },
      },
    });
  }, blocked);

for (const named of [false, true]) {
  test(`a phone that keeps the app from the local network says so, ${named ? 'server named before' : 'on connecting'}`, async ({
    page,
  }) => {
    await shell(page, true);
    await open(page, [2], named);
    let reachable = false;
    await page.route(`${SERVER}/api/auth/status`, route => (reachable ? route.fallback() : route.abort()));
    if (named) {
      await page.reload();
    } else {
      await page.getByLabel('Server address').fill(SERVER);
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
    }
    await expect(page.getByRole('alert')).toContainText('allow Nearby devices');
    expect(await page.evaluate(() => (window as unknown as { asked: unknown[] }).asked[0])).toEqual({
      host: new URL(SERVER).hostname,
    });
    // Reached all the same (a VPN, say): the phone's answer stops nothing.
    reachable = true;
    await page.getByRole('button', { name: named ? 'Try again' : 'Connect', exact: true }).click();
    await expect(page.getByLabel('Password')).toBeVisible();
  });
}

test('Back from the release code returns to the password', async ({ page }) => {
  await open(page, [2]);
  await expect(page.getByLabel('Password')).toBeVisible();
  await page.getByRole('button', { name: 'I have a release code' }).click();
  await expect(page.getByLabel('Release code', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByLabel('Release code', { exact: true })).toHaveCount(0);
  // Forward opens it again.
  await page.goForward();
  await expect(page.getByLabel('Release code', { exact: true })).toBeVisible();
});

test('the status bar follows the app’s light or dark look, also when the phone switches with the app open', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => {
    const calls: unknown[] = [];
    Object.assign(window, {
      __barCalls: calls,
      Capacitor: {
        nativePromise: (plugin: string, method: string, options: Record<string, unknown>) => {
          if (plugin === 'SystemBars') calls.push(`${method} ${String(options.style)}`);
          return Promise.resolve({});
        },
      },
    });
  });
  await open(page, [2]);
  // Signed in, with the workspace's own answers left out: the shell and its preferences are what is looked at.
  await page.route(`${SERVER}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (path === '/api/auth/status') {
      return route.fulfill({ json: { enabled: true, apiLevel: 2, signedIn: true, step: 'done' }, headers });
    }
    return route.fulfill({ status: 404, json: {}, headers });
  });
  await page.reload();
  const last = () => page.evaluate(() => (window as unknown as { __barCalls: string[] }).__barCalls.at(-1));
  await expect.poll(last).toBe('setStyle LIGHT');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(last).toBe('setStyle DARK');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // The Android shell asks again after the phone's switch resets its bars.
  await page.evaluate(() => {
    (window as unknown as { __barCalls: string[] }).__barCalls.length = 0;
    (window as unknown as { olvosBars: () => void }).olvosBars();
  });
  await expect.poll(last).toBe('setStyle DARK');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(last).toBe('setStyle LIGHT');
});

test('in the app, a logo is asked for when its row comes near the screen, not before', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, [2]);
  // Past sign-in, the app talks to the test server; logos are only counted.
  const logos = new Set<string>();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  await page.route(`${SERVER}/**`, async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const { pathname, search } = new URL(request.url());
    if (pathname === '/api/logo') {
      logos.add(search);
      return route.fulfill({ status: 404, headers: cors, body: '' });
    }
    const answer = await page.request.fetch(`${baseURL}${pathname}${search}`, {
      method: request.method(),
      data: request.postData() ?? undefined,
      headers: { 'Content-Type': 'application/json' },
    });
    const changed: Record<string, object> = {
      '/api/auth/status': { apiLevel: 2 },
      // Off on the test server, which asks nobody outside.
      '/api/settings': { logos: true, logosForcedOff: false },
    };
    const extra = changed[pathname];
    return extra
      ? route.fulfill({ json: { ...(await answer.json()), ...extra }, headers: cors })
      : route.fulfill({
          status: answer.status(),
          body: await answer.body(),
          contentType: 'application/json',
          headers: cors,
        });
  });
  await page.reload();
  await page.goto(`${APP}/#/investments`);
  const rows = page.locator('main .avatar.monogram');
  await expect(rows.first()).toBeVisible();
  // Every row is on the page, well below the screen: nothing is asked for yet.
  await expect.poll(() => rows.count()).toBeGreaterThan(5);
  await page.waitForTimeout(500);
  expect(logos.size).toBe(0);
  await rows.last().scrollIntoViewIfNeeded();
  await expect.poll(() => logos.size).toBeGreaterThan(0);
});
