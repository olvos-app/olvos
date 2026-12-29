// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The contribution review while the reporting currency changes: only the chosen currency's answer stays, whatever order
// the reads land in, what was recorded stays in the plan's own currency, and a missing rate leaves its step unknown.
import type { Page, Route } from '@playwright/test';

import { expect, test } from './clock';
import { fitsWidth } from './setup';

const step = (page: Page, name: string) => page.locator('.contribution-review li').filter({ hasText: name });

/** The sample's monthly index buy, $400 on the 1st, as a plan in `currency` with the line in dollars. */
async function savePlan(page: Page, currency: string) {
  const line = {
    name: 'Sample ETF',
    symbol: 'VOO',
    accountIds: ['ibkr'],
    perBuy: 400,
    every: 'month',
    day: 1,
    currency: 'USD',
  };
  const saved = await page.request.post('/api/plan/save', { data: { currency, lines: [line] } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
}

async function choose(page: Page, code: string) {
  await page.getByRole('button', { name: 'Display options', exact: true }).click();
  await page.getByRole('combobox', { name: 'Reporting currency', exact: true }).click();
  await page.getByRole('option', { name: code, exact: true }).click();
  await page.keyboard.press('Escape');
}

/**
 * Holds the review's three reads until released, each named by what it asks; once `hold` is off, reads go on at once,
 * and what was recorded fails while `fail` is on.
 */
async function holdReads(page: Page) {
  const held: { name: string; route: Route }[] = [];
  const state = { hold: true, fail: false };
  const unavailable = (route: Route) => route.fulfill({ status: 503, json: { error: 'Unavailable' } });
  const hold = (name: (route: Route) => string) => async (route: Route) => {
    if (state.hold) return void held.push({ name: name(route), route });
    return state.fail && name(route) === 'actual' ? unavailable(route) : route.continue();
  };
  await page.route(
    '**/api/plan',
    hold(route => `plan ${route.request().postDataJSON().currency}`),
  );
  await page.route(
    '**/api/plan/actual',
    hold(() => 'actual'),
  );
  await page.route(
    '**/api/limits',
    hold(() => 'limits'),
  );
  /**
   * Lets the held reads with this name go on (or answer `failure`), and waits until their answers reach the page;
   * `asked` waits for one to be held first, else any held now go.
   */
  const release = async (name: string, { failure = false, asked = true } = {}) => {
    if (asked) await expect.poll(() => held.some(item => item.name === name)).toBe(true);
    const going = held.filter(item => item.name === name);
    held.splice(0, held.length, ...held.filter(item => item.name !== name));
    await Promise.all(
      going.map(async ({ route }) => {
        const answered = page.waitForResponse(response => response.request() === route.request());
        await (failure ? unavailable(route) : route.continue());
        await answered;
      }),
    );
    // Two frames, so whatever the answer changes is drawn before the next check.
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  return { state, release };
}

for (const order of ['older first', 'newer first'] as const) {
  test(`a currency chosen while the review reads keeps only its own answer, the older one landing ${order === 'older first' ? 'first' : 'last'}`, async ({
    page,
  }) => {
    await savePlan(page, 'USD');
    // Choosing how figures are shown changes nothing saved: the plan stays as it was, and nothing about the plan,
    // its log or the allowances is written while switching, failing and retrying.
    const savedPlan = async () =>
      JSON.stringify(await (await page.request.post('/api/plan', { data: { currency: 'USD' } })).json());
    const planBefore = await savedPlan();
    expect(JSON.parse(planBefore).rows).toHaveLength(1);
    const writes: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      // Every save here is a POST; planning's profile is read at the same address with a GET.
      if (
        request.method() === 'POST' &&
        /^\/api\/(plan\/(save|record|log)|limits\/(save|remove)|planning\/[a-z]+\/(save|remove|clear)|planning\/profile)$/.test(
          path,
        )
      ) {
        writes.push(path);
      }
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/#/planning/month');
    await choose(page, 'EUR');
    const review = page.locator('.contribution-review');
    const planned = step(page, 'What you planned');
    const recorded = step(page, 'What was recorded');
    // In euros: the plan card's own total, and what was recorded in the plan's dollars, as the engine compares it.
    await expect(planned).toContainText(/€[\d,]+\.\d\d this month\./);
    await expect(recorded).toContainText('$400.00 bought so far: On plan (tolerance 5%).');

    const reads = await holdReads(page);
    await page.reload();
    await expect(review).toContainText('Checking…');
    await choose(page, 'USD');
    if (order === 'older first') {
      // The euro answer lands after dollars were chosen: dropped, the card still waits for its own question.
      await reads.release('plan EUR');
      await reads.release('limits');
      await expect(planned).toContainText('Checking…');
      await expect(review).not.toContainText('€');
      // What was recorded can't be read this time, in the plan against actual card either.
      reads.state.fail = true;
      reads.state.hold = false;
      // Asked only once a plan in dollars is there to compare, so there may be none to answer yet.
      await reads.release('actual', { failure: true, asked: false });
      await reads.release('plan USD');
      await expect(recorded).toContainText('Couldn’t read what was recorded this month.');
      await expect(recorded).toHaveAttribute('aria-current', 'step');
      // With nothing recorded to compare, the plan says only its own total, still in dollars.
      await expect(planned).toContainText('$400.00 this month.');
      await expect(review).not.toContainText('Everything here is known');
      reads.state.fail = false;
      await recorded.getByRole('button', { name: 'Try again' }).click();
    } else {
      reads.state.hold = false;
      await reads.release('plan USD');
      // The others may be asked only once the page has its plan; either way they go on now.
      await reads.release('limits', { asked: false });
      await reads.release('actual', { asked: false });
      await expect(planned).toContainText('$400.00 this month, $400.00 of it due by today.');
      // The euro answer lands last, and changes nothing.
      await reads.release('plan EUR');
    }
    // Plan and recorded both in dollars now, the schedule's due beside the plan.
    await expect(planned).toContainText('$400.00 this month, $400.00 of it due by today.');
    await expect(recorded).toContainText('$400.00 bought so far: On plan (tolerance 5%).');
    await expect(recorded).not.toHaveAttribute('aria-current', 'step');
    await expect(review).not.toContainText('€');
    await expect(review).not.toContainText('last known');
    expect(writes).toEqual([]);
    expect(await savedPlan()).toBe(planBefore);
  });
}

test('a plan in a currency with no dated rate leaves what was recorded unknown, never zero, and the line known', async ({
  page,
}) => {
  // Krona has no dated rate here: the dollar line compares in dollars, its total can't reach the plan's krona.
  await savePlan(page, 'SEK');
  const answer = await (
    await page.request.post('/api/plan/actual', { data: { month: '2026-10', tolerance: 5 } })
  ).json();
  expect(answer.currency).toBe('SEK');
  expect(answer.monthResult.rows).toEqual([
    expect.objectContaining({ currency: 'USD', actual: '400.00', status: 'on-plan', reasons: [] }),
  ]);
  expect(answer.monthResult).toMatchObject({ actual: null, status: 'unknown' });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/planning/month');
  const review = page.locator('.contribution-review');
  const recorded = step(page, 'What was recorded');
  await expect(recorded).toContainText('Not known: no exchange rate for a line.');
  await expect(recorded).toHaveAttribute('aria-current', 'step');
  await expect(recorded).not.toContainText('bought so far');
  await expect(review).not.toContainText(/SEK\s?0|kr\s?0|0\.00/);
  await expect(review).not.toContainText('Everything here is known');
  // The plan's step is still known, in the page's euros; the line itself in its dollars.
  await expect(step(page, 'What you planned')).toContainText(/€[\d,]+\.\d\d this month\./);
  const line = page.locator(`.plan-actual-line[data-line="${answer.monthResult.rows[0].id}"] summary`);
  await expect(line).toContainText('$400.00 bought, $400.00 due');
  expect(await fitsWidth(page)).toBeTruthy();
});
