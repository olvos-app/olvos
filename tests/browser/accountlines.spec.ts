// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Accounts' small lines: six months beside each one, with gaps where its history isn't known.
import { expect, test } from './clock';

test('accounts with a history show its last six months beside them, and what is owned is one bar by kind', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/assets');
  const portfolio = page.locator('.account-row').filter({ hasText: 'Long-term portfolio' });
  await expect(portfolio.getByRole('img', { name: 'Long-term portfolio, the last six months' })).toBeVisible();
  await expect(page.locator('.account-row').filter({ hasText: 'Apartment' }).locator('.account-line')).toHaveCount(0);
  const lines = await page
    .locator('.account-line')
    .evaluateAll(nodes => nodes.map(n => Math.round(n.getBoundingClientRect().right)));
  expect(new Set(lines).size).toBe(1);
  await expect(page.getByRole('img', { name: /^What you own, by kind: Cash \d+%, Investments \d+%/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(portfolio.locator('.account-line')).toBeHidden();
});

test('an account line keeps time’s spacing, with gaps for days its history doesn’t know', async ({ page }) => {
  // Six months of insights where the portfolio is known on a few scattered days only.
  await page.route('**/api/insights', async route => {
    const asked = route.request().postDataJSON() as { from: string; to: string };
    const response = await route.fetch();
    const body = await response.json();
    if (body.accounts?.ibkr && asked.from < asked.to.slice(0, 7)) {
      // A month of days, two months nobody knows, then the last month; one lone day in between.
      const days: string[] = [];
      for (
        let d = new Date(`${asked.from}T12:00:00Z`);
        d.toISOString().slice(0, 10) <= asked.to;
        d.setUTCDate(d.getUTCDate() + 1)
      ) {
        const day = d.toISOString().slice(0, 10);
        const back = (Date.parse(`${asked.to}T12:00:00Z`) - d.getTime()) / 86_400_000;
        const ahead = (d.getTime() - Date.parse(`${asked.from}T12:00:00Z`)) / 86_400_000;
        if (ahead < 30 || back < 30 || Math.round(ahead) === 90) days.push(day);
      }
      // The first day rebuilt from statements rather than saved.
      body.accounts.ibkr.series = days.map((date, i) => ({
        date,
        total: String(20000 + i * 50),
        invested: null,
        ...(i === 0 ? { estimated: true } : {}),
      }));
    }
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/assets');
  const line = page.locator('.account-row').filter({ hasText: 'Long-term portfolio' }).locator('.account-line svg');
  await expect(line).toBeVisible();
  // Separate runs, not one line joined across the unknown months; a lone known day still drawn (a dash, not nothing).
  const paths = await line
    .locator('path:not(.sparkline-baseline)')
    .evaluateAll(nodes => nodes.map(n => n.getAttribute('d') ?? ''));
  expect(paths.length).toBeGreaterThan(1);
  for (const d of paths) expect(d).toMatch(/L/);
  for (const d of paths) {
    for (const x of [...d.matchAll(/[ML]([\d.]+),/g)].map(m => Number(m[1]))) expect(x).toBeLessThanOrEqual(100);
  }
  const row = page.locator('.account-row').filter({ hasText: 'Long-term portfolio' });
  await expect(row.locator('.account-line')).toHaveClass(/estimated/);
  await expect(
    row.getByRole('img', { name: 'Long-term portfolio, the last six months, partly estimated' }),
  ).toBeVisible();
});

test('a full daily history is one unbroken line, and a single unknown day breaks it', async ({ page }) => {
  let missing = -1;
  await page.route('**/api/insights', async route => {
    const asked = route.request().postDataJSON() as { from: string; to: string };
    const response = await route.fetch();
    const body = await response.json();
    if (body.accounts?.ibkr && asked.from < asked.to.slice(0, 7)) {
      // Every day of the range known (the range is 180 days, so the server sends it whole).
      const start = Date.parse(`${asked.from}T12:00:00Z`);
      const step = (Date.parse(`${asked.to}T12:00:00Z`) - start) / 179;
      const series = Array.from({ length: 180 }, (_, i) => ({ i }))
        .filter(({ i }) => i !== missing)
        .map(({ i }) => ({
          date: new Date(start + Math.round(i * step)).toISOString().slice(0, 10),
          total: String(20000 + i * 10),
          invested: null,
        }));
      body.accounts.ibkr.series = series;
    }
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/assets');
  const line = page.locator('.account-row').filter({ hasText: 'Long-term portfolio' }).locator('.account-line svg');
  await expect(line).toBeVisible();
  await expect(line.locator('path:not(.sparkline-baseline)')).toHaveCount(1);
  missing = 90;
  await page.reload();
  await expect(line.locator('path:not(.sparkline-baseline)')).toHaveCount(2);
});

test('a cash account known only on its sync days is drawn as those days, not a line between them', async ({ page }) => {
  await page.route('**/api/insights', async route => {
    const asked = route.request().postDataJSON() as { from: string; to: string };
    const response = await route.fetch();
    const body = await response.json();
    if (asked.from < asked.to.slice(0, 7)) {
      // Three monthly syncs, nothing known between them.
      const days = ['2026-08-15', '2026-09-15', '2026-10-15'];
      body.cash = {
        ...(body.cash ?? {}),
        cash: {
          currency: 'EUR',
          estimated: 0,
          series: days.map((date, i) => ({ date, total: String(12000 + i * 200) })),
        },
      };
    }
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/assets');
  const line = page.locator('.account-row').filter({ hasText: 'Everyday account' }).locator('.account-line svg');
  await expect(line).toBeVisible();
  await expect(line.locator('path:not(.sparkline-baseline)')).toHaveCount(3);
});

test('an investment account with a few saved values is drawn as those values, not a line between them', async ({
  page,
}) => {
  await page.route('**/api/insights', async route => {
    const asked = route.request().postDataJSON() as { from: string; to: string };
    const response = await route.fetch();
    const body = await response.json();
    if (body.accounts?.ibkr && asked.from < asked.to.slice(0, 7)) {
      body.accounts.ibkr.series = ['2026-08-15', '2026-09-15', '2026-10-15'].map((date, i) => ({
        date,
        total: String(20000 + i * 500),
        invested: null,
      }));
    }
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/#/assets');
  const line = page.locator('.account-row').filter({ hasText: 'Long-term portfolio' }).locator('.account-line svg');
  await expect(line).toBeVisible();
  await expect(line.locator('path:not(.sparkline-baseline)')).toHaveCount(3);
});
