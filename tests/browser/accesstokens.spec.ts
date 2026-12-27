// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// MCP token opt-in and revocation persist without exposing the once-only credential after reload.
import { expect, test } from './clock';
import { fitsWidth } from './setup';

test('Access tokens creates and revokes an MCP token on a narrow dark screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/settings/tokens');
  const section = page.getByRole('region', { name: 'Access tokens', exact: true });
  await expect(section.getByRole('heading', { name: 'Access tokens', exact: true })).toBeVisible();
  await section.getByRole('textbox', { name: 'Token name' }).fill('My AI client');
  await section.getByRole('checkbox', { name: 'REST read', exact: true }).check();
  await section.getByRole('button', { name: 'Create access token' }).click();
  await expect(section.getByRole('button', { name: 'Copy access token' })).toBeVisible();
  await expect(section.getByRole('button', { name: 'Revoke My AI client' })).toBeVisible();
  await expect(section.getByText('Last used: Never')).toBeVisible();
  const listed = await (await page.request.get('/api/access-tokens')).json();
  expect(listed.tokens).toHaveLength(1);
  expect(listed.tokens[0].hash).toBeUndefined();
  expect(listed.tokens[0].secret).toBeUndefined();
  expect(listed.tokens[0].scopes).toEqual(['mcp', 'read']);
  expect(await fitsWidth(page)).toBeTruthy();
  await page.reload();
  await expect(section.getByRole('button', { name: 'Copy access token' })).toHaveCount(0);
  await section.getByRole('button', { name: 'Revoke My AI client' }).click();
  // Asked again, in place: the second press revokes.
  await expect(section.getByText('Anything using this token stops reaching Olvos at once.')).toBeVisible();
  await section.getByRole('button', { name: 'Revoke My AI client' }).click();
  await expect(section.getByRole('button', { name: 'Revoke My AI client' })).toHaveCount(0);
  await page.reload();
  await expect(section.getByText('No access tokens.', { exact: false })).toBeVisible();
  expect((await (await page.request.get('/api/access-tokens')).json()).tokens).toHaveLength(0);
  // The record of it is in Security's recent activity.
  await page.goto('/#/settings/security');
  await expect(page.getByText('Revoked access token “My AI client”')).toBeVisible();
});

test('an access token without a name or a use says what is missing under its field', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/settings/tokens');
  const section = page.getByRole('region', { name: 'Access tokens', exact: true });
  const create = section.getByRole('button', { name: 'Create access token' });
  await create.click();
  await expect(section.locator('.form-error')).toHaveText(['Fill this in.']);
  await expect(section.getByRole('textbox', { name: 'Token name' })).toBeFocused();
  await section.getByRole('textbox', { name: 'Token name' }).fill('Script');
  await section.getByRole('checkbox', { name: 'MCP', exact: true }).uncheck();
  await create.click();
  await expect(section.getByRole('alert')).toHaveText('Choose at least one: MCP or REST read.');
  await section.getByRole('checkbox', { name: 'REST read', exact: true }).check();
  await expect(section.getByRole('alert')).toHaveCount(0);
});
