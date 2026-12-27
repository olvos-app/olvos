// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Syncing every source ends with how each one went, and a source that didn't finish has its own way on.
import { localDate } from '../../shared/core/period.mjs';
import { expect, type Page, test } from './clock';
import { removeSource } from './controls';

async function post(page: Page, path: string, body: unknown) {
  const response = await page.request.post(`/api/${path}`, { data: body });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}

test('syncing every source lists each one; one with something to confirm has its own Review', async ({ page }) => {
  test.setTimeout(60_000);
  await post(page, 'workspace', { version: 1, demo: false, accounts: [], transactions: [] });
  const connect = (label: string) =>
    post(page, 'sources/connect', {
      providerId: 'etoro',
      label,
      credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
    });
  // A source already set up: Sync all finds it up to date, nothing to do.
  const kept = await connect('Kept portfolio');
  const snapshot = await post(page, 'sources/preview', { connectionId: kept.id });
  await post(page, 'sources/apply', {
    connectionId: kept.id,
    previewId: snapshot.id,
    accountId: 'new',
    fxMode: 'auto',
  });
  await page.goto(`/#/sources`);
  await page.getByRole('button', { name: 'Sync all', exact: true }).click();
  const outcome = page.getByRole('region', { name: 'Sync finished' });
  await expect(outcome).toBeVisible({ timeout: 20_000 });
  await expect(outcome.getByRole('status')).toContainText('1 source up to date.');
  const row = (label: string) => outcome.getByRole('listitem').filter({ hasText: label });
  // A source with news has its own row; one with nothing new is named on the shared Up to date line.
  await expect(outcome).toContainText(/Up to date: .*Kept portfolio|Kept portfolio.*new transaction/s);
  await expect(row('Kept portfolio').getByRole('button')).toHaveCount(0);
  await outcome.getByRole('button', { name: 'Close sync results' }).click();
  await expect(outcome).toHaveCount(0);

  // One whose accounts haven't been chosen yet (the synthetic broker has one account, so the first goes first),
  // beside an account typed in, so saving the review stays on this page.
  await removeSource(page, kept.id);
  await post(page, 'workspace', {
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'typed',
        name: 'Everyday',
        institution: 'Manual',
        kind: 'Cash',
        currency: 'EUR',
        amount: '1000.00',
        fx: '1',
        asOf: localDate(),
        fxDate: localDate(),
      },
    ],
    transactions: [],
  });
  await connect('Fresh portfolio');
  await page.reload();
  await page.getByRole('button', { name: 'Sync all', exact: true }).click();
  await expect(outcome.getByRole('status')).toContainText('0 sources up to date, 1 needs you.', { timeout: 20_000 });
  await expect(row('Fresh portfolio')).toContainText('Found something to confirm');
  // Review opens what Sync all just read, with no second read (the pause between reads hasn't passed).
  await row('Fresh portfolio').getByRole('button', { name: 'Review Fresh portfolio', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review before saving', exact: true });
  await expect(review).toBeVisible({ timeout: 20_000 });
  await review.getByRole('button', { name: 'Save portfolio', exact: true }).click();
  await expect(review).toHaveCount(0);
  // Saved, its row and the count say so.
  await expect(outcome.getByRole('status')).toContainText('1 source up to date');
  await expect(outcome).toContainText(/Up to date: .*Fresh portfolio|Fresh portfolio.*new transaction/s);
  await expect(row('Fresh portfolio').getByRole('button')).toHaveCount(0);
  // Closed, the results are gone until the next sync.
  await outcome.getByRole('button', { name: 'Close sync results' }).click();
  await expect(outcome).toHaveCount(0);
});

test('a source whose access was withdrawn while syncing every source offers Show, which goes to its card', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await post(page, 'workspace', { version: 1, demo: false, accounts: [], transactions: [] });
  const source = await post(page, 'sources/connect', {
    providerId: 'etoro',
    label: 'Withdrawn portfolio',
    credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
  });
  // The bank withdrawing access only shows on reading; the server then answers "expired" for that source. The
  // synthetic broker can't withdraw access, so its answer is stood in for here.
  await page.route('**/api/sources/sync-all', route =>
    route.fulfill({
      json: {
        results: [
          {
            id: source.id,
            label: 'Withdrawn portfolio',
            status: 'expired',
            message: 'Your bank access has expired or was revoked. Reconnect to approve access again.',
          },
        ],
      },
    }),
  );
  await page.goto(`/#/sources`);
  await page.getByRole('button', { name: 'Sync all', exact: true }).click();
  const outcome = page.getByRole('region', { name: 'Sync finished' });
  await expect(outcome.getByRole('status')).toContainText('0 sources up to date, 1 needs you.', { timeout: 20_000 });
  const row = outcome.getByRole('listitem').filter({ hasText: 'Withdrawn portfolio' });
  // Trying again can't bring access back: no Try again, only the way to its card.
  await expect(row.getByRole('button', { name: /Try again/ })).toHaveCount(0);
  await row.getByRole('button', { name: 'Show Withdrawn portfolio', exact: true }).click();
  await expect(page.locator(`#source-${source.id}`)).toBeFocused();
  await expect(page.locator(`#source-${source.id}`)).toBeInViewport();
});

test('a review saved with one account left out sends that choice and settles the source in the results', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await post(page, 'workspace', {
    version: 1,
    demo: false,
    accounts: [
      {
        id: 'typed',
        name: 'Everyday',
        institution: 'Manual',
        kind: 'Cash',
        currency: 'EUR',
        amount: '1000.00',
        fx: '1',
        asOf: localDate(),
        fxDate: localDate(),
      },
    ],
    transactions: [],
  });
  await post(page, 'sources/connect', {
    providerId: 'etoro',
    label: 'Two accounts',
    credentials: { apiKey: 'synthetic-public', userKey: 'synthetic-private' },
  });
  // The synthetic broker has one account; its review here shows a second, so one can be left out.
  await page.route('**/api/sources/sync', async route => {
    const response = await route.fetch();
    const body = await response.json();
    if (body.status === 'review') {
      const [first] = body.preview.snapshot.accounts;
      body.preview.snapshot.accounts.push({ ...first, externalId: 'second-account', name: 'Second account' });
    }
    await route.fulfill({ response, json: body });
  });
  let sent: { externalAccountId: string; accountId: string }[] = [];
  await page.route('**/api/sources/apply', async route => {
    sent = route.request().postDataJSON().mappings;
    const workspace = await (await page.request.get(`/api/workspace`)).json();
    await route.fulfill({ json: { workspace, added: 0 } });
  });
  await page.goto(`/#/sources`);
  await page.getByRole('button', { name: 'Sync all', exact: true }).click();
  const outcome = page.getByRole('region', { name: 'Sync finished' });
  const row = outcome.getByRole('listitem').filter({ hasText: 'Two accounts' });
  await expect(row).toContainText('Found something to confirm', { timeout: 20_000 });
  await row.getByRole('button', { name: 'Review Two accounts', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review before saving', exact: true });
  await expect(review.getByRole('region', { name: 'Second account' })).toBeVisible({ timeout: 20_000 });
  const second = review.getByLabel('Destination for Second account', { exact: true });
  await second.click();
  await page.getByRole('option', { name: 'Don’t add', exact: true }).click();
  await review.getByRole('button', { name: /^Save/ }).click();
  await expect(review).toHaveCount(0);
  // Both choices are sent: the account left out is remembered, so it isn't asked about again.
  expect(sent).toEqual(
    expect.arrayContaining([
      { externalAccountId: 'second-account', accountId: 'skip' },
      expect.objectContaining({ accountId: 'new' }),
    ]),
  );
  expect(sent).toHaveLength(2);
  await expect(outcome.getByRole('status')).toContainText('1 source up to date');
  await expect(row.getByRole('button')).toHaveCount(0);
});
