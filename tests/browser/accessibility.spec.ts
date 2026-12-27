// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Axe accessibility rules on every page, sub-page, settings section and main dialog, in both themes and at
// phone width.
import { settled, violations } from './axe';
import { expect, type Page, test } from './clock';
import { chartIndicators, chartTools, chosen, closeChartTools } from './controls';

const PAGES = [
  'overview',
  'investments',
  'investments/ibkr',
  'markets',
  'markets/EXON.DE',
  'cash-flow',
  'cash-flow/reports',
  'cash-flow/transactions',
  'assets',
  'assets/home',
  'planning',
  'planning/goal',
  'planning/growth',
  'planning/retirement',
  'planning/loan',
  'planning/choices',
  'planning/month',
  'planning/compare',
  'planning/decisions',
  'sources',
  'tools',
  'tools/rates',
  'settings',
  'settings/display',
  'settings/alerts',
  'settings/categories',
  'settings/security',
  'settings/tokens',
  'settings/agreement',
  'settings/beneficiaries',
  'settings/market',
  'settings/data',
  'settings/health',
  'settings/about',
];

/** A Planning tool's tab: an unknown address falls back to the first, so the sweep checks it reached the one it names. */
const TOOL_TABS: Record<string, string> = {
  growth: 'Growth',
  retirement: 'Retirement',
  goal: 'Goal',
  loan: 'Debt',
  choices: 'Choices',
};

async function open(page: Page, route: string) {
  // A fresh load each time: a reload straight after a hash change is interrupted in Firefox and WebKit.
  await page.goto('about:blank');
  await page.goto(`/#/${route}`);
  const tool = TOOL_TABS[route.replace(/^planning\//, '')];
  if (tool) await expect.poll(() => chosen(page, 'Planning')).toBe(tool);
  await settled(page);
}

// Each test audits many pages in a row; WebKit needs longer than the 30-second default for that.
test.describe.configure({ timeout: 180_000 });

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every page meets WCAG AA in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    for (const route of PAGES) {
      await open(page, route);
      expect(await violations(page), route).toEqual([]);
    }
  });

  test(`the main dialogs meet WCAG AA in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });

    await open(page, 'assets');
    await page
      .getByRole('button', { name: /Add account or asset/ })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await violations(page), 'add account').toEqual([]);

    await open(page, 'investments');
    await page.getByRole('button', { name: /^AAPL,? Apple\b/ }).click();
    await expect(page.getByRole('heading', { name: 'Apple', level: 1 })).toBeVisible();
    expect(await violations(page), 'holding').toEqual([]);
    await page.getByRole('button', { name: 'Edit holding facts', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /^Facts for / })).toBeVisible();
    expect(await violations(page), 'holding facts').toEqual([]);

    await open(page, 'markets/EXON.DE');
    await expect(page.locator('.pro-plot')).toHaveAttribute('data-ready', 'true');
    const chart = page.locator('.price-chart').first();
    await chartTools(chart);
    await page.getByRole('button', { name: 'Drawing tools', exact: true }).click();
    expect(await violations(page), 'pro chart').toEqual([]);
    await chartIndicators(chart);
    await expect(page.getByRole('button', { name: /Bollinger bands/ })).toBeVisible();
    expect(await violations(page), 'pro chart indicators').toEqual([]);
    await page.keyboard.press('Escape');
    await chartTools(chart);
    await page.getByRole('button', { name: 'Drawing tools', exact: true }).click();
    await closeChartTools(chart);

    await open(page, 'overview');
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Search and commands' })).toBeVisible();
    expect(await violations(page), 'command palette').toEqual([]);
  });
}

test('pages meet WCAG AA at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of [
    'overview',
    'investments',
    'investments/ibkr',
    'cash-flow',
    'planning/goal',
    'sources',
    'settings',
  ]) {
    await open(page, route);
    expect(await violations(page), route).toEqual([]);
  }
});

// Theme presets change neutrals (Field also its selection colours), where contrast lives: each is audited on the
// busiest pages.
for (const colorScheme of ['light', 'dark'] as const) {
  test(`the theme presets meet WCAG AA in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    for (const preset of ['field', 'grove', 'paper', 'slate', 'stone', 'contrast']) {
      await page.goto('about:blank');
      await page.goto('/#/settings/appearance');
      await page
        .getByRole('radiogroup', { name: 'Theme', exact: true })
        .getByRole('radio', { name: new RegExp(preset === 'contrast' ? 'High contrast' : preset, 'i') })
        .click();
      for (const route of ['overview', 'cash-flow', 'investments', 'settings']) {
        await open(page, route);
        expect(await violations(page), `${preset}: ${route}`).toEqual([]);
      }
    }
  });
}

// A monogram takes one of the eight chart colours from its name, so the sample's names reach only some of them:
// each colour is measured here, in every preset and theme.
test('a monogram reads at 4.5:1 in every chart colour, preset and theme', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.locator('main')).toBeVisible();
  const weakest = await page.evaluate(() => {
    const channels = (colour: string) => {
      const n = (colour.match(/[\d.]+/g) ?? []).map(Number);
      return colour.startsWith('color(') ? n.slice(0, 3) : n.slice(0, 3).map(v => v / 255);
    };
    const luminance = (colour: string) => {
      const [r, g, b] = channels(colour).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const root = document.documentElement;
    const kept = { preset: root.dataset.preset, theme: root.dataset.theme };
    const found: string[] = [];
    for (const preset of ['field', 'grove', 'paper', 'slate', 'stone', 'contrast']) {
      for (const theme of ['light', 'dark']) {
        root.dataset.preset = preset;
        root.dataset.theme = theme;
        for (let i = 1; i <= 8; i++) {
          const mark = document.createElement('span');
          mark.className = 'avatar monogram';
          mark.style.setProperty('--tint', `var(--chart-${i})`);
          mark.textContent = 'AB';
          document.body.append(mark);
          const style = getComputedStyle(mark);
          const [light, dark] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
          const ratio = (light + 0.05) / (dark + 0.05);
          if (ratio < 4.5) found.push(`${preset} ${theme} chart-${i}: ${ratio.toFixed(2)}`);
          mark.remove();
        }
      }
    }
    Object.assign(root.dataset, kept);
    return found;
  });
  expect(weakest).toEqual([]);
});
