// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Read-only report: show proof and limits without fetching a provider or changing the workspace.
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace } from './setup';
for (const colorScheme of ['light', 'dark'] as const) {
  test(`saved-data checks are read-only and usable on phones in ${colorScheme}`, async ({ page }) => {
    const before = await (await page.request.get('/api/workspace')).json();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    let sourceWrites = 0;
    page.on('request', request => {
      if (/\/api\/sources\/(sync|details|preview|apply|connect)/.test(request.url())) sourceWrites++;
    });
    await page.goto('/#/sources');
    await page.getByRole('button', { name: 'Check saved data', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Check saved data', exact: true });
    await expect(dialog.getByText('Money in and out between two balances', { exact: true })).toHaveCount(2);
    await dialog.locator('summary').filter({ hasText: 'Long-term portfolio' }).click();
    await expect(dialog).toContainText('Can’t be checked yet');
    await expect(dialog).toContainText('Transaction coverage: missing');
    await expect(dialog).toContainText('your own categories can’t stand in for them');
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await dialog.getByRole('button', { name: 'Run checks again', exact: true }).click();
    await expect(dialog.locator('.reconciliation-summary')).toBeVisible();
    expect(await (await page.request.get('/api/workspace')).json()).toEqual(before);
    expect(sourceWrites).toBe(0);
  });
}

test('each account in Check saved data says what its checks found, and the count says across how many', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  await page.getByRole('button', { name: 'Check saved data', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Check saved data', exact: true });
  await expect(dialog.locator('.reconciliation-count')).toHaveText(/^Accounts checked: \d+, checks: \d+$/);
  await expect(dialog.getByText('Review evidence')).toHaveCount(0);
  for (const line of await dialog.locator('.reconciliation-account summary > span').allTextContents()) {
    expect(line).toMatch(
      /^(Amounts agree|Difference to review|Can’t be checked yet|\d+ agree, \d+ can’t be checked yet), [A-Z]{3}$/,
    );
  }
});

// Every kind of verdict side by side, from a synthetic report: a difference always leads its account's line and opens
// it, an account where some checks can't be made yet says how many of each, and the summary adds up across accounts.
test('Check saved data says each mix of verdicts plainly, a difference first', async ({ page }) => {
  const check = (id: string, status: 'matched' | 'difference' | 'unknown') => ({
    id,
    title: `Synthetic check ${id}`,
    status,
    reason: `Synthetic reason ${id}.`,
    ...(status === 'unknown' ? {} : { saved: '100.00', expected: status === 'matched' ? '100.00' : '90.00' }),
    ...(status === 'difference' ? { difference: '10.00' } : {}),
  });
  await page.route('**/api/reconciliation', route =>
    route.fulfill({
      json: {
        generatedOn: '2026-10-20',
        accounts: [
          {
            id: 'a',
            name: 'Synthetic agrees',
            currency: 'EUR',
            checks: [check('a1', 'matched'), check('a2', 'matched')],
          },
          {
            id: 'b',
            name: 'Synthetic some unknown',
            currency: 'USD',
            checks: [check('b1', 'matched'), check('b2', 'unknown'), check('b3', 'unknown')],
          },
          {
            id: 'c',
            name: 'Synthetic one off',
            currency: 'GBP',
            checks: [check('c1', 'matched'), check('c2', 'difference'), check('c3', 'unknown')],
          },
          { id: 'd', name: 'Synthetic nothing yet', currency: 'EUR', checks: [check('d1', 'unknown')] },
        ],
      },
    }),
  );
  await loadWorkspace(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/sources');
  await page.getByRole('button', { name: 'Check saved data', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Check saved data', exact: true });
  await expect(dialog.locator('.reconciliation-count')).toHaveText('Accounts checked: 4, checks: 9');
  const line = (name: string) => dialog.locator('.reconciliation-account').filter({ hasText: name });
  await expect(line('Synthetic agrees').locator('summary > span')).toHaveText('Amounts agree, EUR');
  await expect(line('Synthetic some unknown').locator('summary > span')).toHaveText(
    '1 agree, 2 can’t be checked yet, USD',
  );
  await expect(line('Synthetic one off').locator('summary > span')).toHaveText('Difference to review, GBP');
  await expect(line('Synthetic nothing yet').locator('summary > span')).toHaveText('Can’t be checked yet, EUR');
  // Only the account with a difference opens by itself, showing the amounts that differ.
  await expect(line('Synthetic one off')).toHaveAttribute('open');
  for (const name of ['Synthetic agrees', 'Synthetic some unknown', 'Synthetic nothing yet']) {
    await expect(line(name)).not.toHaveAttribute('open');
  }
  await expect(
    line('Synthetic one off')
      .getByRole('region', { name: /Synthetic check c2/ })
      .getByText('Difference to review'),
  ).toBeVisible();
  const summary = dialog.locator('.reconciliation-summary');
  await expect(summary).toContainText('4 Amounts agree');
  await expect(summary).toContainText('1 Difference to review');
  await expect(summary).toContainText('4 Can’t be checked yet');
  expect(await fitsWidth(page)).toBe(true);
});
