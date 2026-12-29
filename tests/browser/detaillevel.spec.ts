// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Simple shows the essentials with nothing to arrange; Advanced adds page views, Customise and technical sections.
// The level is a browser preference and survives a reload.
import { expect, test } from './clock';
import { choose } from './controls';

test.describe('simple detail level', () => {
  test.beforeEach(async ({ page }) => {
    // The shared fixture starts every spec in Advanced. Cleared once per test, so a level chosen in the test survives
    // the reload it checks.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('detail-cleared')) return;
      sessionStorage.setItem('detail-cleared', '1');
      localStorage.removeItem('olvos-detail');
    });
  });

  test('a new browser starts simple: no view pickers, Customise or technical sections', async ({ page }) => {
    await page.goto('/#/overview');
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Overview view', exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Overview view', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Customise', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Saved views', exact: true })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'What moved it' })).toBeVisible();
    await expect(page.locator('[data-widget="keys"]')).toHaveCount(0);
    await expect(page.locator('[data-widget="moneyFlow"]')).toBeVisible();
    await expect(page.locator('[data-widget="holdings"]')).toHaveCount(0);

    await page.goto('/#/investments');
    await expect(page.getByRole('heading', { name: 'Investments', exact: true })).toBeVisible();
    // Two views: two buttons, not a dropdown.
    await expect(page.getByRole('group', { name: 'Page view', exact: true }).getByRole('button')).toHaveText([
      'Essentials',
      'Allocation',
    ]);
    await expect(page.getByRole('button', { name: 'Customise', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Risk', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Manage classifications', exact: true })).toHaveCount(0);
    // A holding's Lots tab has no lots in Simple, but the switch is right there and works without leaving.
    await page
      .getByRole('button', { name: /^VOO,? Vanguard S&P 500 ETF\b/ })
      .first()
      .click();
    const holding = page.locator('main');
    await choose(holding, 'Holding sections', 'Lots');
    await expect(holding.getByRole('heading', { name: 'Lots', exact: true })).toHaveCount(0);
    await holding.getByRole('button', { name: 'Switch to Advanced', exact: true }).click();
    await expect(holding.getByRole('heading', { name: 'Lots', exact: true })).toBeVisible();
    await page.goto('/#/settings/appearance');
    await page
      .getByRole('group', { name: 'Detail', exact: true })
      .last()
      .getByRole('button', { name: 'Simple' })
      .click();

    await page.goto('/#/settings');
    await expect(
      page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Data health' }),
    ).toHaveCount(0);
    // Access tokens are a connection, not an expert feature: Simple has them too.
    await page.goto('/#/settings/tokens');
    await expect(page.getByRole('heading', { name: 'Access tokens', level: 2 })).toBeVisible();
    await page.goto('/#/settings/appearance');
    await expect(
      page.getByRole('group', { name: 'Detail', exact: true }).last().getByRole('button', { name: 'Simple' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('Cash flow opens on this month; its four views stay in sight, and nothing is out of reach', async ({ page }) => {
    await page.goto('/#/cash-flow');
    const views = page.getByRole('group', { name: 'Page view', exact: true });
    await expect(views.getByRole('button')).toHaveText(['Spending', 'Transactions', 'Coming up', 'Review']);
    // All four in the row, none cut or off its edge, on a phone too.
    expect(await views.evaluate(row => row.scrollWidth - row.clientWidth)).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { name: 'Budgets' })).toHaveCount(0);
    await views.getByRole('button', { name: 'Coming up' }).click();
    await expect(page.getByRole('heading', { name: 'Cash forecast', exact: true })).toBeVisible();
    // What left the opening view is one tap away without Advanced.
    await views.getByRole('button', { name: 'Review' }).click();
    for (const name of ['Monthly review', 'Categories over time', 'Budgets', 'Spending events']) {
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    }
  });

  test('Planning starts with the month and has the debts, and says there is more in Advanced', async ({ page }) => {
    await page.goto('/#/planning');
    await expect(page.getByRole('heading', { name: 'Did the buys happen?' })).toBeVisible();
    const main = page.locator('main');
    await choose(main, 'Planning', 'Debt');
    await expect(page).toHaveURL(/planning\/loan/);
    const more = main.getByRole('button', { name: 'More in Advanced', exact: true });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(more).toHaveCount(0);
    // The page stays on the tool, the focus on its views, which now offer the rest.
    await expect(page).toHaveURL(/planning\/loan/);
    await expect(main.locator('.plan-tabs button:visible').first()).toBeFocused();
    await choose(main, 'Planning', 'Decisions');
    await expect(page).toHaveURL(/planning\/decisions/);
  });

  test('Investments opens everything from More in Advanced; a page with nothing left out has no such button', async ({
    page,
  }) => {
    await page.goto('/#/cash-flow');
    await expect(page.getByRole('group', { name: 'Page view', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'More in Advanced', exact: true })).toHaveCount(0);
    await page.goto('/#/investments');
    await page.getByRole('button', { name: 'More in Advanced', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Page view', exact: true })).toContainText('Everything');
    await expect(page.getByRole('heading', { name: 'Risk', exact: true })).toBeVisible();
  });

  test('the chosen view is highlighted right after Advanced turns to Simple', async ({ page }) => {
    // The display menu's switch, so the page stays: Advanced draws its views as a dropdown, Simple as buttons.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/#/cash-flow');
    await page.getByRole('button', { name: 'Display options' }).click();
    const detail = page.getByRole('group', { name: 'Detail', exact: true });
    await detail.getByRole('button', { name: 'Advanced' }).click();
    await expect(page.getByRole('combobox', { name: 'Page view', exact: true })).toBeVisible();
    await detail.getByRole('button', { name: 'Simple' }).click();
    const views = page.getByRole('group', { name: 'Page view', exact: true });
    const chosen = views.getByRole('button', { name: 'Spending' });
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    const width = await chosen.evaluate(button => (button as HTMLElement).offsetWidth);
    await expect
      .poll(() => views.evaluate(row => parseFloat(getComputedStyle(row).getPropertyValue('--thumb-w')) || 0))
      .toBe(width);
  });

  test('switching to Advanced brings the controls back and is remembered', async ({ page }) => {
    // Switch in Settings, which every screen size has (the top-bar switch is desktop only).
    await page.goto('/#/settings/appearance');
    await page
      .getByRole('group', { name: 'Detail', exact: true })
      .last()
      .getByRole('button', { name: 'Advanced' })
      .click();
    await page.goto('/#/overview');
    await expect(page.getByRole('button', { name: 'Customise', exact: true })).toBeVisible();
    const picker = page
      .getByRole('group', { name: 'Overview view', exact: true })
      .or(page.getByRole('combobox', { name: 'Overview view', exact: true }));
    await expect(picker).toBeVisible();
    await expect(page.locator('[data-widget="change"]')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Customise', exact: true })).toBeVisible();
    await page.goto('/#/investments');
    await expect(page.getByRole('button', { name: 'Customise', exact: true })).toBeVisible();
    await page.goto('/#/settings');
    await expect(
      page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Data health' }),
    ).toBeVisible();
    await page.goto('/#/settings/appearance');
    await page
      .getByRole('group', { name: 'Detail', exact: true })
      .last()
      .getByRole('button', { name: 'Simple' })
      .click();
    await page.goto('/#/overview');
    await expect(page.getByRole('button', { name: 'Customise', exact: true })).toHaveCount(0);
  });
});
