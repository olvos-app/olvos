// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Erasing everything from Settings: the word typed first, then no account and no source left.
import { expect, test } from './clock';

test('erasing everything needs the typed word, takes the sources too and starts the app again', async ({ page }) => {
  const source = {
    providerId: 'etoro',
    label: 'Example broker',
    credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
  };
  expect((await page.request.post('/api/sources/connect', { data: source })).ok()).toBeTruthy();
  const connections = async () => (await (await page.request.get('/api/sources')).json()).connections;
  expect(await connections()).toHaveLength(1);
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(`/#/settings/data`);
  await page.getByRole('button', { name: 'Erase everything…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Erase everything' });
  const erase = dialog.getByRole('button', { name: 'Erase everything' });
  await expect(erase).toBeDisabled();
  await dialog.getByLabel('Type ERASE to confirm').fill('ERASE');
  await erase.click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await (await page.request.get(`/api/workspace`)).json()).accounts.length).toBe(0);
  expect(await connections()).toEqual([]);
});

test('a page left open through an erase or on another device never brings the old plan back', async ({
  page,
  otherBrowser,
}) => {
  const profile = async () => (await (await page.request.get('/api/planning/profile')).json()).values;
  const spending = () => page.getByRole('textbox', { name: /^Monthly spending in retirement/ });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/planning/retirement');
  await spending().fill('4321');
  await expect.poll(profile).toMatchObject({ spend: 4321 });
  const elsewhere = await (await otherBrowser({ viewport: { width: 1280, height: 900 } })).newPage();
  await elsewhere.goto('/#/planning/retirement');
  await expect(elsewhere.getByRole('textbox', { name: /^Monthly spending in retirement/ })).toHaveValue(/4[.,]?321/);
  await elsewhere.goto('about:blank');

  expect((await page.request.post('/api/erase', { data: { confirm: 'ERASE' } })).ok()).toBeTruthy();
  // Typed on the page still open: the numbers it was typed among are gone, so the page takes what is there now.
  await page.getByRole('textbox', { name: /^Saved each month/ }).fill('77');
  await expect(spending()).not.toHaveValue(/4[.,]?321/);
  expect(await profile()).toEqual({});
  // The other browser kept a copy from before; opening it again doesn't send that either.
  await elsewhere.goto('/#/planning/retirement');
  await expect(elsewhere.getByRole('heading', { level: 1 })).toBeVisible();
  await expect.poll(() => elsewhere.evaluate(() => localStorage.getItem('olvos-planning'))).toBe('{}');
  expect(await profile()).toEqual({});
});

test('a number typed just before leaving is saved, but not over data erased since', async ({ page }) => {
  const profile = async () => (await (await page.request.get('/api/planning/profile')).json()).values;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/planning/growth');
  const years = page.getByRole('textbox', { name: /^Years/ });
  await years.fill('25');
  await page.goto('about:blank');
  await expect.poll(profile).toMatchObject({ years: 25 });

  await page.goto('/#/planning/growth');
  await expect(years).toHaveValue('25');
  const sent: number[] = [];
  // The save sent on leaving arrives after the erase.
  await page.route('**/api/planning/profile', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await page.request.post('/api/erase', { data: { confirm: 'ERASE' } });
    const response = await route.fetch();
    sent.push(response.status());
    await route.fulfill({ response }).catch(() => undefined);
  });
  await years.fill('31');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect.poll(() => sent).toEqual([409]);
  expect(await profile()).toEqual({});
});
