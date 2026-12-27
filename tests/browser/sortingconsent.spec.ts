// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sorting spending with the AI provider is its own choice: setting a provider up for the assistant leaves it off, and
// Settings says what it sends and to whom. The test server's provider is synthetic; nothing is sent anywhere.
import { expect, test } from './clock';

test('sorting with the AI provider stays off after setting one up, names what it sends and to whom, and keeps a failed save in view', async ({
  page,
}) => {
  await page.goto('/#/settings/assistant');
  const sorting = page.getByRole('switch', { name: 'Sort spending with my AI provider' });
  await expect(sorting).toBeDisabled();
  await expect(
    page.getByText('Set up a provider below first. Nothing is sent until you switch this on.'),
  ).toBeVisible();

  const configured = await page.request.post('/api/assistant/configure', {
    data: { id: 'ollama', model: 'llama3.2', active: true },
  });
  expect(configured.ok()).toBeTruthy();
  await page.reload();
  await expect(sorting).toBeEnabled();
  await expect(sorting).toHaveAttribute('aria-checked', 'false');
  await expect(
    page.getByText(
      'Sends the names of shops without a category to Ollama (on your machine) after a sync. Never amounts, dates or accounts.',
    ),
  ).toBeVisible();
  expect((await (await page.request.post('/api/categories/auto', { data: {} })).json()).enabled).toBe(false);

  // Another tab makes another provider the default: this switch still names the first, so the server refuses it.
  const other = await page.request.post('/api/assistant/configure', {
    data: { id: 'custom', base: 'http://127.0.0.1:11600/v1', model: 'example-model', active: true },
  });
  expect(other.ok()).toBeTruthy();
  await sorting.click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'The provider changed. Check it, then switch this on again.' }),
  ).toBeVisible();
  await expect(sorting).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText(/to Other OpenAI-compatible after a sync/)).toBeVisible();
  expect((await (await page.request.post('/api/categories/auto', { data: {} })).json()).enabled).toBe(false);

  await sorting.click();
  await expect(sorting).toHaveAttribute('aria-checked', 'true');
  expect((await (await page.request.post('/api/categories/auto', { data: {} })).json()).enabled).toBe(true);

  // A save that fails says so beside the switch, which stays as saved.
  await page.route('**/api/categories/auto/enable', route =>
    route.fulfill({ status: 500, json: { error: 'Could not save this setting.' } }),
  );
  await sorting.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not save this setting.' })).toBeVisible();
  await expect(sorting).toHaveAttribute('aria-checked', 'true');
  await page.unroute('**/api/categories/auto/enable');
  await sorting.click();
  await expect(sorting).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('alert').filter({ hasText: 'Could not save this setting.' })).toHaveCount(0);
});
