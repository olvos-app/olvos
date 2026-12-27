// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Market data: providers in order, a key that switches its provider on and is never shown again.
import { expect, test } from './clock';

test('market data providers: add a key, reorder, switch off, remove the key', async ({ page }) => {
  await page.goto('/#/settings/market');
  const list = page.locator('.provider-list');
  await expect(list.getByRole('listitem').first()).toContainText('Yahoo Finance');
  const finnhub = list.getByRole('listitem').filter({ hasText: 'Finnhub' });
  await expect(finnhub).toContainText('Needs a key');
  await expect(page.getByRole('switch', { name: 'Use Finnhub' })).toBeDisabled();

  await page.getByRole('button', { name: 'Add Finnhub key' }).click();
  await finnhub.getByRole('textbox', { name: 'Finnhub key' }).fill('synthetic-key-123');
  await finnhub.getByRole('button', { name: 'Save key' }).click();
  await expect(finnhub).not.toContainText('Needs a key');
  // Saved is not the same as working: until a read has used it, the key is said to be unchecked.
  await expect(finnhub).toContainText('Key saved, not used yet');
  await expect(page.getByRole('switch', { name: 'Use Finnhub' })).toBeChecked();
  const listed = await page.request.get('/api/market-providers');
  expect(await listed.text()).not.toContain('synthetic-key-123');

  // Once for each provider standing before it, however many there are (each press waits for the one before to save).
  const up = page.getByRole('button', { name: 'Move Finnhub up' });
  const before = await list
    .getByRole('listitem')
    .evaluateAll(items => items.findIndex(item => item.textContent?.includes('Finnhub')));
  expect(before).toBeGreaterThan(0);
  for (let i = 0; i < before; i++) await up.click();
  await expect(up).toBeDisabled();
  await page.goto('about:blank');
  await page.goto('/#/settings/market');
  await expect(list.getByRole('listitem').first()).toContainText('Finnhub');

  await page.getByRole('switch', { name: 'Use Yahoo Finance' }).click();
  await expect(page.getByRole('switch', { name: 'Use Yahoo Finance' })).not.toBeChecked();
  await page.getByRole('switch', { name: 'Use Yahoo Finance' }).click();

  await page.getByRole('button', { name: 'Change Finnhub key' }).click();
  // Asked twice: the key can't be read back once it's gone.
  await finnhub.getByRole('button', { name: 'Remove key' }).click();
  await expect(finnhub).toContainText('can’t be shown again');
  await finnhub.getByRole('button', { name: 'Remove key' }).click();
  await expect(finnhub).toContainText('Needs a key');
});

test('the assistant as a reader of headline tone is off until switched on, and other switches leave it alone', async ({
  page,
}) => {
  await page.goto('/#/settings/market');
  const row = page.locator('.provider-list').getByRole('listitem').filter({ hasText: 'Your AI assistant' });
  // Each provider's note sits behind its info button.
  await row.getByRole('button', { name: 'What is Your AI assistant?' }).click();
  await expect(page.getByRole('dialog').filter({ hasText: 'Off until you turn it on.' })).toBeVisible();
  await page.keyboard.press('Escape');
  const reader = page.getByRole('switch', { name: 'Use Your AI assistant' });
  await expect(reader).not.toBeChecked();
  await page.getByRole('switch', { name: 'Use Wikidata' }).click();
  await expect(page.getByRole('switch', { name: 'Use Wikidata' })).not.toBeChecked();
  await page.getByRole('switch', { name: 'Use Wikidata' }).click();
  await expect(page.getByRole('switch', { name: 'Use Wikidata' })).toBeChecked();
  await expect(reader).not.toBeChecked();
  await reader.click();
  await expect(reader).toBeChecked();
  await page.goto('about:blank');
  await page.goto('/#/settings/market');
  await expect(reader).toBeChecked();
});
