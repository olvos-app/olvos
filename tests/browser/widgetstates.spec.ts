// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A gallery of every Overview card in its hard states: with nothing to show, with its reads failing, and with long
// names. Each card says something in each state, never a blank card, a row of zeros or a figure that isn't one.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { localDate } from '../../shared/core/period.mjs';
import overview from '../../src/i18n/en/overview.json' with { type: 'json' };
import { expect, type Page, test } from './clock';
import { showWidgets } from './controls';
import { loadWorkspace } from './setup';

// Read from the app's own names of the cards, so a new card is checked here without being listed.
const IDS = Object.keys(overview.widgets);
// Cards whose figures all come from a read of their own: when it fails they say so, never "nothing yet".
const SAYS_FAILED = [
  'budgets',
  'cashflow',
  'change',
  'crypto',
  'goals',
  'holdings',
  'milestones',
  'monthly',
  'outlook',
  'performers',
  'plan',
  'risk',
  'runway',
  'sources',
  'upcoming',
];
const NOT_A_FIGURE = /\bNaN\b|Infinity|undefined|\[object Object\]/;

async function open(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await showWidgets(page, IDS);
  await expect(page.locator('[data-widget]')).toHaveCount(IDS.length);
}

/** Every card on the page says something under its title and shows no non-figure. */
async function eachCard(page: Page, state: string) {
  const cards = page.locator('[data-widget]');
  for (const card of await cards.all()) {
    const id = await card.getAttribute('data-widget');
    await card.scrollIntoViewIfNeeded();
    // Loading ends: a card still busy after its reads settle would stay a placeholder.
    await expect(card.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 });
    const text = (await card.innerText()).trim();
    expect
      .soft(text.split('\n').filter(Boolean).length, `${id} (${state}) says more than its title`)
      .toBeGreaterThan(1);
    expect.soft(text, `${id} (${state})`).not.toMatch(NOT_A_FIGURE);
    // A list never lists rows that are all zero.
    for (const amount of await card.locator('.list-row .end strong').allInnerTexts()) {
      expect.soft(amount, `${id} (${state}) lists a zero row`).not.toMatch(/^[^\d]*0([.,]00)?$/);
    }
  }
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, `${state}: no sideways scrolling at 390 px`).toBeLessThanOrEqual(390);
}

test('every card says something with nothing to show', async ({ page }) => {
  // One bare account: with none at all Olvos opens its welcome instead of Overview.
  const today = localDate();
  const wallet = {
    id: 'wallet',
    name: 'Wallet',
    institution: 'Manual',
    kind: 'Cash',
    currency: 'EUR',
    amount: '25.00',
  };
  const workspace = {
    version: 1,
    demo: false,
    accounts: [{ ...wallet, fx: '1', asOf: today, fxDate: today }],
    transactions: [],
  };
  await loadWorkspace(page, workspace);
  await open(page);
  await eachCard(page, 'empty');
  // Nothing to project and nobody to count are said in words, not as a flat line or "0 providers".
  await expect.soft(page.locator('[data-widget="outlook"]')).toContainText('to see a year ahead');
  await expect.soft(page.locator('[data-widget="outlook"] .outlook')).toHaveCount(0);
  await expect.soft(page.locator('[data-widget="sources-distribution"]')).toContainText('all kept by hand');
});

test('every card says something when its reads fail', async ({ page }) => {
  // The workspace itself loads; every read a card makes on its own fails (some reads send their filters by POST).
  await page.route(/\/api\/(?!workspace|session|preferences|settings|status|auth)[^?]*/, route =>
    route.fulfill({ status: 500, body: '{"error":"Failed"}' }),
  );
  await open(page);
  await eachCard(page, 'failed');
  for (const id of SAYS_FAILED) {
    await expect.soft(page.locator(`[data-widget="${id}"] .read-failed`), `${id} says its read failed`).toBeVisible();
  }
  // With no exchange rates, accounts in other currencies are said to be left out of the total, not dropped quietly.
  await expect.soft(page.locator('[data-widget="allocation"] .widget-left-out')).toBeVisible();
  // Debt to assets with an account left out could be off either way: unknown, with the reason under it.
  await expect.soft(page.locator('[data-widget="keys"]')).toContainText('2 accounts have no figure');
  // An account with no figure can sort below the rows shown: the Accounts card says how many it doesn't show.
  await expect.soft(page.locator('[data-widget="accounts"]')).toContainText('2 more accounts have no figure');
});

test('every card keeps long names inside it', async ({ page }) => {
  const long = 'A rather long account name that keeps going well past the width of a phone';
  const workspace = demoWorkspace();
  workspace.accounts = workspace.accounts.map(a => ({ ...a, name: `${a.name}: ${long}`, institution: long }));
  await loadWorkspace(page, workspace);
  await open(page);
  await eachCard(page, 'long');
  for (const card of await page.locator('[data-widget]').all()) {
    const box = (await card.boundingBox())!;
    // Text cut short inside an element that clips it counts as inside: only what shows has to fit.
    const inside = await card.evaluate((el, right) => {
      const clipped = (child: Element) => {
        for (let up = child.parentElement; up && up !== el; up = up.parentElement) {
          if (getComputedStyle(up).overflowX !== 'visible') return true;
        }
        return false;
      };
      return [...el.querySelectorAll('*')].every(
        child => clipped(child) || child.getBoundingClientRect().right <= right + 1,
      );
    }, box.x + box.width);
    expect(inside, `${await card.getAttribute('data-widget')} keeps its text inside the card`).toBeTruthy();
  }
  // A long name is cut short on its line: no row in a card grows past two lines of text.
  for (const row of await page.locator('[data-widget] .list-row').all()) {
    expect.soft((await row.boundingBox())!.height, await row.innerText()).toBeLessThanOrEqual(72);
  }
});

test('with no exchange rate, Accounts & assets says its totals are incomplete and makes up no loss', async ({
  page,
}) => {
  await page.route('**/api/fx', route => route.fulfill({ status: 500, body: '{"error":"Failed"}' }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/assets');
  await expect(page.getByText('Incomplete: 2 accounts have no figure')).toBeVisible();
  await expect(page.getByText('Leaves out 2 accounts with no figure')).toBeVisible();
  // An account it can't convert shows no figure, rather than a made-up one (its group has one account, so no header total).
  const investments = page.getByRole('region', { name: 'Investments' });
  await expect(investments.locator('.group-head .num')).toHaveCount(0);
  await expect(investments.locator('.account-row').first()).toContainText('—');
  await expect(page.getByText(/since (September|October)/)).toHaveCount(0);
});
