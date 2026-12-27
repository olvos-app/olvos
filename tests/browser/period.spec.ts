// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The chosen period: how far it goes, how long it stays and where it is shown.
import { expect, test } from './clock';

test('the period chosen stays over a reload, and a new tab starts on this month', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/cash-flow');
  const trigger = page.getByRole('button', { name: /, reporting dates$/ }).first();
  const now = await trigger.getAttribute('aria-label');
  await page.getByRole('button', { name: 'Previous period' }).first().click();
  await expect(trigger).not.toHaveAttribute('aria-label', now!);
  const chosen = await trigger.getAttribute('aria-label');
  await page.reload();
  await expect(trigger).toHaveAttribute('aria-label', chosen!);
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 900 });
  await other.goto('/#/cash-flow');
  await expect(other.getByRole('button', { name: /, reporting dates$/ }).first()).toHaveAttribute('aria-label', now!);
});

test('on a phone, Reports has its period under the heading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow/reports');
  const heading = page.getByRole('heading', { level: 1 });
  const period = page.locator('.page-period');
  await expect(period).toBeVisible();
  await expect(period.getByRole('button', { name: 'Next period', exact: true })).toBeVisible();
  const [h, p] = [(await heading.boundingBox())!, (await period.boundingBox())!];
  expect(p.y).toBeGreaterThan(h.y);
});

test('the next period stops at the one under way', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  const next = page.getByRole('button', { name: 'Next period', exact: true }).first();
  await expect(next).toBeDisabled();
  await page.getByRole('button', { name: 'Previous period', exact: true }).first().click();
  await expect(next).toBeEnabled();
});
