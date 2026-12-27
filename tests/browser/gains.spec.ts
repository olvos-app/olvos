// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Gains and losses: What drove the period, and the colours they are drawn in (Settings → Appearance).
import { expect, test } from './clock';
import { chooseView } from './controls';

test('gains can be shown in red, as in markets where red means up, and the choice is remembered', async ({ page }) => {
  await page.goto('/#/settings/appearance');
  const token = (name: string) =>
    page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  const green = await token('--positive');
  const red = await token('--negative');
  const choice = page.getByRole('group', { name: 'Gains and losses', exact: true });
  await choice.getByRole('button', { name: 'Gains red', exact: true }).click();
  await expect.poll(() => token('--positive')).toBe(red);
  expect(await token('--negative')).toBe(green);

  await page.goto('/#/cash-flow');
  // Money in on the list (the answer panel above uses its own ink for every figure on it).
  const kept = page
    .locator('.cash-transactions')
    .getByText(/^\+€[\d,]+\.\d\d$/)
    .first();
  await expect(kept).toBeVisible();
  // Figures fade in as the page settles, so wait for the colour rather than reading it mid-way.
  const colours = () =>
    kept.evaluate(el => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--positive)';
      document.body.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(el).color === expected;
    });
  await expect.poll(colours).toBe(true);

  // A fresh load, not a reload then a navigation, which browsers can interrupt.
  await page.goto('about:blank');
  await page.goto('/#/settings/appearance');
  await expect(choice.getByRole('button', { name: 'Gains red', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await choice.getByRole('button', { name: 'Gains green', exact: true }).click();
  await expect.poll(() => token('--positive')).toBe(green);
});

test('a row in What drove this period opens its holding', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'What drove this period' }) });
  const row = card.locator('.diverging-open').first();
  await row.scrollIntoViewIfNeeded();
  await expect(row.locator('.identity .avatar')).toBeVisible();
  // The row leads with the short name; the full one under it is the page's title.
  const name = (await row.locator('.identity-text > small').first().textContent())!.trim();
  await row.click();
  await expect(page).toHaveURL(/#\/investments\/holding\?key=/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
});

test('What drove this period adds up to what the period earned, the rest on its own row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  await chooseView(page, 'Everything');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'What drove this period' }) });
  await card.scrollIntoViewIfNeeded();
  await expect(card).toContainText('gained or lost, money added left out');
  await expect(card.locator('.diverging li .diverging-name').filter({ hasText: 'Not split by holding' })).toBeVisible();
  const amount = (text: string) => {
    const m = text.replace(/\u2212/g, '-').match(/([+-]?)[^\d+-]*([\d,]+\.\d{2})/)!;
    return (m[1] === '-' ? -1 : 1) * Number(m[2].replace(/,/g, ''));
  };
  const earned = amount(
    (await card.textContent())!.match(/([+\u2212-]?€[\d,.]+) gained or lost, money added left out/)![1],
  );
  const rows = await card.locator('.diverging li > strong').allTextContents();
  const sum = rows.reduce((total, text) => total + amount(text), 0);
  expect(Math.abs(sum - earned)).toBeLessThan(0.02 * rows.length);
});
