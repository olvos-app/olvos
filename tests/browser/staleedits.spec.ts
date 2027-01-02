// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Two pages open on the same workspace: what one saves never takes away what it didn't know about, and a change to what
// the other changed is refused, said plainly and read again without losing what was typed.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { type BrowserContext, expect, type Page, test } from './clock';
import { accountAction, choose } from './controls';
import { loadWorkspace } from './setup';

const account = (id: string, extra: object = {}) => ({
  id,
  name: `Synthetic ${id}`,
  institution: 'Manual',
  kind: 'Cash',
  currency: 'EUR',
  amount: '1000.00',
  fx: '1',
  asOf: '2026-10-01',
  fxDate: '2026-10-01',
  ...extra,
});
type Stored = ReturnType<typeof account> & Record<string, unknown>;
const row = (id: string, accountId: string) => ({
  id,
  accountId,
  date: '2026-10-05',
  description: `Shop ${id}`,
  amount: '10.00',
  kind: 'Expense',
  category: 'Groceries',
});
async function load(page: Page, accounts: object[] = [account('a'), account('b')]) {
  const workspace = {
    version: 1,
    demo: false,
    accounts,
    transactions: accounts.map(a => row(`t-${(a as Stored).id}`, (a as Stored).id)),
  };
  await loadWorkspace(page, workspace);
}
type Saved = { demo: boolean; accounts: Stored[]; transactionCount: number };
const read = async (page: Page): Promise<Saved> => (await page.request.get('/api/workspace')).json();
const rowsOf = async (page: Page) => (await (await page.request.get('/api/workspace/rows')).json()).rows;
const ids = async (page: Page) => (await read(page)).accounts.map(a => a.id);
const of = async (page: Page, id: string) => (await read(page)).accounts.find(a => a.id === id)!;
/** Saved elsewhere meanwhile. */
async function elsewhere(page: Page, id: string, extra: object) {
  const was = await of(page, id);
  const data = { demo: false, change: [{ was, now: { ...was, ...extra } }] };
  expect((await page.request.post('/api/workspace/change', { data })).ok()).toBeTruthy();
}
const add = async (page: Page, extra: object) =>
  expect((await page.request.post('/api/workspace/change', { data: { demo: false, add: [extra] } })).ok()).toBeTruthy();
async function second(context: BrowserContext, hash: string) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(hash);
  return page;
}
/** Another page changes a sample transaction's note: the sample has changed since this page read it. */
const noteElsewhere = async (page: Page, note: string) => {
  const [row] = (await (await page.request.post('/api/transactions', { data: { accountId: 'cash' } })).json()).rows;
  expect((await page.request.post('/api/transactions/details', { data: { id: row.id, note } })).ok()).toBeTruthy();
};
const CHANGED = 'This was changed elsewhere meanwhile, so nothing was saved. Check it and try again.';
const dialogOf = (page: Page) => page.getByRole('dialog');

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

test('an edit on a page opened before an account was added in another keeps that account and its transactions', async ({
  page,
  context,
}) => {
  await load(page, [account('a')]);
  await page.goto('/#/assets');
  await expect(page.getByText('Synthetic a').first()).toBeVisible();

  // The other page adds an account and imports into it.
  const other = await second(context, '/#/assets?add=1');
  await dialogOf(other)
    .getByRole('button', { name: /^Bank or cash/ })
    .click();
  await dialogOf(other).getByLabel('Name', { exact: true }).fill('Added there');
  await dialogOf(other).getByLabel('Value', { exact: true }).fill('300');
  await dialogOf(other).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialogOf(other)).toHaveCount(0);
  const added = (await read(page)).accounts.find(a => a.name === 'Added there')!;
  const text = 'Date,Description,Amount\n2026-10-02,SYNTHETIC SHOP,-12.40\n';
  const data = { name: 'synthetic.csv', text, accountId: added.id };
  expect((await (await page.request.post('/api/import/commit', { data })).json()).added).toBe(1);

  await accountAction(page, 'Synthetic a', 'Edit');
  await dialogOf(page).getByLabel('Name', { exact: true }).fill('Renamed here');
  await dialogOf(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(page.getByText('Added there').first()).toBeVisible();
  const saved = await read(page);
  expect(saved.accounts.map(a => a.name).sort()).toEqual(['Added there', 'Renamed here']);
  expect(saved.transactionCount).toBe(2);
});

test('an account changed in both pages: the second is told, sees the change and keeps what it typed', async ({
  page,
  context,
}) => {
  await load(page);
  await page.goto('/#/assets');
  await accountAction(page, 'Synthetic a', 'Edit');
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name', { exact: true }).fill('Typed here');
  await dialog.getByText('More options').click();
  await dialog.getByLabel('Keep at least', { exact: false }).fill('50');

  const other = await second(context, '/#/assets');
  await accountAction(other, 'Synthetic a', 'Edit');
  await dialogOf(other).getByLabel('Value', { exact: true }).fill('2500');
  await dialogOf(other).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialogOf(other)).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  const now = await of(page, 'a');
  expect([now.name, now.amount, now.reserve]).toEqual(['Synthetic a', '2500', undefined]);
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Typed here');
  await expect(dialog.getByLabel('Keep at least', { exact: false })).toHaveValue('50');
  await expect(dialog.getByLabel('Value', { exact: true })).toHaveValue('2500');
  // It is still a form with something typed: closing asks first.
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await of(page, 'a');
  expect([saved.name, saved.amount, saved.reserve]).toEqual(['Typed here', '2500', '50']);
});

test('choices and a rate typed by hand survive a refused save too', async ({ page }) => {
  await load(page, [account('a', { kind: 'Investments', currency: 'USD', fx: '0.9' }), account('b')]);
  await page.goto('/#/assets');
  await accountAction(page, 'Synthetic a', 'Edit');
  const dialog = dialogOf(page);
  await dialog.getByText('Exchange rate: daily reference rate (change)').click();
  await dialog.getByRole('combobox', { name: 'Exchange rate mode' }).click();
  await page.getByRole('option', { name: 'Enter a manual rate' }).click();
  await dialog.getByLabel('Value of 1 USD in EUR').fill('0.5');
  await dialog.getByRole('combobox', { name: 'In totals', exact: true }).click();
  await page.getByRole('option', { name: /^Hidden/ }).click();
  await elsewhere(page, 'a', { name: 'Named there', costBasisMethod: 'lifo' });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Named there');
  await expect(dialog.getByLabel('Value of 1 USD in EUR')).toHaveValue('0.5');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await of(page, 'a');
  expect([saved.name, saved.status, saved.fx, saved.costBasisMethod]).toEqual(['Named there', 'hidden', '0.5', 'lifo']);
});

test('choices made in another page show after a refused save, and stay when it is saved', async ({ page }) => {
  // With no payments: their currency would hold the account's.
  await loadWorkspace(page, { version: 1, demo: false, accounts: [account('a'), account('b')], transactions: [] });
  await page.goto('/#/assets');
  await accountAction(page, 'Synthetic a', 'Edit');
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name', { exact: true }).fill('Typed here');
  await elsewhere(page, 'a', { status: 'hidden', currency: 'USD', fx: '0.9', kind: 'Property' });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  await expect(dialog.getByRole('combobox', { name: 'In totals', exact: true })).toContainText('Hidden');
  await expect(dialog.getByRole('combobox', { name: 'Currency', exact: true })).toContainText('USD');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await of(page, 'a');
  expect([saved.name, saved.status, saved.currency, saved.kind]).toEqual(['Typed here', 'hidden', 'USD', 'Property']);
});

test('an account removed in another page: the edit is refused, what was typed stays, then the page catches up', async ({
  page,
}) => {
  await load(page, [account('a', { kind: 'Property' }), account('b')]);
  // Its own page, which closes once the account is gone.
  await page.goto('/#/assets/a');
  await page.getByRole('button', { name: 'Edit details', exact: true }).click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Name', { exact: true }).fill('Typed here');
  const data = { demo: false, remove: [await of(page, 'a')], rows: await rowsOf(page) };
  expect((await page.request.post('/api/workspace/change', { data })).ok()).toBeTruthy();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'This account was removed elsewhere meanwhile. Nothing was saved.',
  );
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Typed here');
  expect(await ids(page)).toEqual(['b']);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('Synthetic a')).toHaveCount(0);
  await expect(page.getByText('Synthetic b').first()).toBeVisible();
});

test('deleting an account changed in another page is refused once, then deletes only that one', async ({ page }) => {
  await load(page);
  await page.goto('/#/assets');
  await accountAction(page, 'Synthetic a', 'Edit');
  const dialog = dialogOf(page);
  await elsewhere(page, 'a', { amount: '2000.00' });
  await add(page, account('c'));
  await dialog.getByRole('button', { name: 'Delete…', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('alert').first()).toHaveText(CHANGED);
  expect(await ids(page)).toEqual(['a', 'b', 'c']);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await ids(page)).toEqual(['b', 'c']);
  // Undo brings back that one, and is refused once something newer is there.
  await page.getByRole('button', { name: 'Undo account change', exact: true }).click();
  await expect.poll(() => ids(page)).toEqual(['a', 'b', 'c']);
});

test('rows imported into an account while its delete is asked about stop the delete, and stay', async ({ page }) => {
  await load(page);
  await page.goto('/#/assets');
  await accountAction(page, 'Synthetic a', 'Edit');
  const dialog = dialogOf(page);
  // Deleting waits until the account's rows are read.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/workspace/rows**', async route => {
    await held;
    await route.fallback();
  });
  await dialog.getByRole('button', { name: 'Delete…', exact: true }).click();
  const confirm = dialog.getByRole('button', { name: 'Delete', exact: true });
  await expect(confirm).toBeDisabled();
  release();
  await expect(confirm).toBeEnabled();
  await page.unroute('**/api/workspace/rows**');
  // Another tab imports into it.
  const text = 'Date,Description,Amount\n2026-10-02,SYNTHETIC SHOP,-12.40\n';
  const imported = await page.request.post('/api/import/commit', { data: { name: 'x.csv', text, accountId: 'a' } });
  expect((await imported.json()).added).toBe(1);
  await confirm.click();
  await expect(dialog.getByRole('alert').first()).toHaveText(CHANGED);
  expect((await read(page)).transactionCount).toBe(3);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect(await ids(page)).toEqual(['b']);
});

test('an undo refused over something newer changes nothing and shows it', async ({ page }) => {
  await load(page);
  await page.goto('/#/assets');
  await accountAction(page, 'Synthetic a', 'Edit');
  await dialogOf(page).getByLabel('Name', { exact: true }).fill('Renamed here');
  await dialogOf(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialogOf(page)).toHaveCount(0);
  await add(page, account('c'));
  const before = { accounts: (await read(page)).accounts, rows: await rowsOf(page) };
  expect(before.accounts.map(a => a.name)).toEqual(['Renamed here', 'Synthetic b', 'Synthetic c']);
  const refused = page.waitForResponse('**/api/workspace/undo');
  await page.getByRole('button', { name: 'Undo account change', exact: true }).click();
  expect((await refused).status()).toBe(409);
  await expect(page.getByRole('region', { name: 'Undo recent account change' })).toContainText(
    'This undo expired. Review the current account values.',
  );
  await expect(page.getByText('Synthetic c').first()).toBeVisible();
  expect({ accounts: (await read(page)).accounts, rows: await rowsOf(page) }).toEqual(before);
});

test('showing a hidden account again is refused when it changed, and the notice says so', async ({ page }) => {
  await load(page, [account('a', { status: 'hidden' }), account('b')]);
  await page.goto('/#/assets');
  await choose(page, 'Show', /^Hidden/);
  await elsewhere(page, 'a', { name: 'Named there' });
  await add(page, account('c'));
  await page.getByRole('button', { name: 'Show Synthetic a again', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: CHANGED })).toBeVisible();
  await page.getByRole('button', { name: 'Show Named there again', exact: true }).click();
  await expect.poll(async () => (await of(page, 'a')).status).toBeUndefined();
  expect(await ids(page)).toEqual(['a', 'b', 'c']);
});

test('a value recorded in another page for the same day is not written over, and what was typed stays', async ({
  page,
}) => {
  await load(page, [account('a', { kind: 'Property', amount: '200.00', asOf: '2025-01-15' }), account('b')]);
  await page.goto('/#/assets/a');
  await page.getByRole('button', { name: 'Update value', exact: true }).first().click();
  const dialog = dialogOf(page);
  const record = (date: string, amount: string, was: string | null = null) =>
    page.request.post('/api/valuations/save', { data: { accountId: 'a', date, amount, was } });
  expect((await record('2026-05-05', '300.00')).ok()).toBeTruthy();
  await dialog.getByLabel('Value (EUR)').fill('350');
  await dialog.getByLabel('On', { exact: true }).fill('2026-05-05');
  await dialog.getByRole('button', { name: 'Save value', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  await expect(dialog.getByLabel('Value (EUR)')).toHaveValue('350');
  await expect(dialog.getByRole('list', { name: 'Past values' })).toContainText('€300.00');
  expect((await of(page, 'a')).amount).toBe('300.00');
  // Deleting one that has another value by now is refused the same way.
  expect((await record('2026-05-05', '310.00', '300.00')).ok()).toBeTruthy();
  await dialog.getByRole('button', { name: /^Delete value from May 5/ }).click();
  await expect(dialog.getByRole('list', { name: 'Past values' })).toContainText('€310.00');
  // Seen now, so the same save is a change like any other.
  await dialog.getByRole('button', { name: 'Save value', exact: true }).click();
  await expect.poll(async () => (await of(page, 'a')).amount).toBe('350');
});

test('a value whose account was edited since can still be deleted: the list shows what the server holds', async ({
  page,
}) => {
  const valuations = [
    { date: '2026-04-01', amount: '200.00' },
    { date: '2026-05-01', amount: '210.00' },
  ];
  await load(page, [
    account('a', { kind: 'Property', amount: '210.00', asOf: '2026-05-01', valuations }),
    account('b'),
  ]);
  // The account's own value edited on the same day, as Edit account does.
  await elsewhere(page, 'a', { amount: '250.00' });
  await page.goto('/#/assets/a');
  await page.getByRole('button', { name: 'Update value', exact: true }).first().click();
  const dialog = dialogOf(page);
  await expect(dialog.getByRole('list', { name: 'Past values' })).toContainText('€250.00');
  await dialog.getByRole('button', { name: /^Delete value from May 1/ }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => (await of(page, 'a')).amount).toBe('200.00');
  // And it can be put back.
  await dialog.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(async () => (await of(page, 'a')).amount).toBe('250.00');
});

test('a confirmation whose rows couldn’t be read says so, and reads them again on asking', async ({ page }) => {
  await load(page);
  await page.goto('/#/settings/data');
  let failures = 1;
  await page.route('**/api/workspace/rows**', route =>
    failures-- > 0 ? route.fulfill({ status: 500, json: { error: 'Couldn’t read them.' } }) : route.fallback(),
  );
  await page.getByRole('button', { name: 'Start with an empty workspace…', exact: true }).click();
  const dialog = dialogOf(page);
  const clear = dialog.getByRole('button', { name: 'Clear and start fresh', exact: true });
  await expect(dialog.getByRole('alert')).toContainText('Couldn’t read them.');
  await expect(clear).toBeDisabled();
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await clear.click();
  await expect(dialog).toHaveCount(0);
  expect(await ids(page)).toEqual([]);

  // The same in a delete confirmation, and in leaving the sample.
  await load(page);
  await page.goto('/#/assets');
  await page.reload();
  await accountAction(page, 'Synthetic a', 'Edit');
  failures = 1;
  await dialog.getByRole('button', { name: 'Delete…', exact: true }).click();
  await expect(dialog.getByRole('alert').first()).toContainText('Couldn’t read them.');
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Keep it', exact: true }).click();
  await page.keyboard.press('Escape');
  await loadWorkspace(page);
  await page.goto('/#/overview');
  await page.reload();
  failures = 1;
  await page.getByRole('button', { name: 'Start with my own data' }).first().click();
  await expect(dialog.getByRole('alert')).toContainText('Couldn’t read them.');
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Start fresh/ })).toBeEnabled();
});

test('clearing the workspace doesn’t take an account added in another page', async ({ page }) => {
  await load(page);
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Start with an empty workspace…', exact: true }).click();
  // Its revision is read on opening: what changes elsewhere after that stops it.
  await expect(dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true })).toBeEnabled();
  await add(page, account('c'));
  const dialog = dialogOf(page);
  await dialog.getByRole('button', { name: 'Clear and start fresh', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  expect(await ids(page)).toEqual(['a', 'b', 'c']);
  await dialog.getByRole('button', { name: 'Clear and start fresh', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await ids(page)).toEqual([]);
});

test('“Start with my own data” pressed in a page that still shows the sample keeps the real data and shows it', async ({
  page,
  context,
}) => {
  await page.goto('/#/assets');
  await page.getByRole('button', { name: 'Start with my own data' }).first().click();
  await expect(dialogOf(page).getByRole('button', { name: /^Start fresh/ })).toBeEnabled();

  const other = await second(context, '/#/assets');
  await other.getByRole('button', { name: 'Start with my own data' }).first().click();
  await expect(dialogOf(other).getByRole('button', { name: /^Start fresh/ })).toBeEnabled();
  await dialogOf(other)
    .getByRole('button', { name: /^Start fresh/ })
    .click();
  await expect(dialogOf(other)).toHaveCount(0);
  await add(page, account('real'));

  await dialogOf(page)
    .getByRole('button', { name: /^Start fresh/ })
    .click();
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(page.locator('.hero-value')).toContainText('1,000');
  expect(await ids(page)).toEqual(['real']);
});

test('the sample changed in another page stops it being cleared, until the change was seen', async ({ page }) => {
  // The sample takes no new account, from any page.
  const typed = await page.request.post('/api/workspace/change', { data: { demo: true, add: [account('typed')] } });
  expect(typed.status()).toBe(409);
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Start with an empty workspace…', exact: true }).click();
  await expect(dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true })).toBeEnabled();
  await noteElsewhere(page, 'Changed elsewhere');
  const clear = dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true });
  await clear.click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText(CHANGED);
  // Seen now, and cleared with the rest as asked.
  await clear.click();
  await expect(dialogOf(page)).toHaveCount(0);
  const saved = await read(page);
  expect([saved.demo, saved.accounts]).toEqual([false, []]);
});

test('clearing in a page that still shows the sample takes none of the real data there since', async ({ page }) => {
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Start with an empty workspace…', exact: true }).click();
  await expect(dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true })).toBeEnabled();
  const data = await (await page.request.get('/api/workspace/rows')).json();
  expect((await page.request.post('/api/workspace/sample/leave', { data })).ok()).toBeTruthy();
  await add(page, account('real'));
  await dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true }).click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText(
    'The sample was loaded or left elsewhere meanwhile. Nothing was saved.',
  );
  expect(await ids(page)).toEqual(['real']);
});

test('clearing in the sample takes a loan added there too, in one step, or nothing', async ({ page }) => {
  // A loan saved among the sample: cleared with it.
  const loan = account('my-loan', { kind: 'Debt', loan: { linkedAssetId: 'home', annualRate: 3 } });
  const sample = demoWorkspace();
  await loadWorkspace(page, { ...sample, accounts: [...sample.accounts, loan] });
  await page.goto('/#/settings/data');
  await page.getByRole('button', { name: 'Start with an empty workspace…', exact: true }).click();
  await expect(dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true })).toBeEnabled();
  await page.route('**/api/workspace/reset', route => route.fulfill({ status: 500, json: { error: 'Stopped here.' } }));
  const clear = dialogOf(page).getByRole('button', { name: 'Clear and start fresh', exact: true });
  await clear.click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText('Stopped here.');
  const before = await read(page);
  expect([before.demo, before.accounts.length]).toEqual([true, demoWorkspace().accounts.length + 1]);
  expect(before.accounts.find(a => a.id === 'my-loan')!.loan).toEqual(loan.loan);
  await page.unroute('**/api/workspace/reset');
  await clear.click();
  await expect(dialogOf(page)).toHaveCount(0);
  const saved = await read(page);
  expect([saved.demo, saved.accounts, saved.transactionCount]).toEqual([false, [], 0]);
});

test('a budget set before exploring the sample is still there after it', async ({ page }) => {
  await load(page, []);
  const limits = { currency: 'EUR', limits: { Groceries: '250' } };
  expect((await page.request.post('/api/budgets/save', { data: limits })).ok()).toBeTruthy();
  await page.goto('/#/overview');
  await page.getByRole('button', { name: /Explore with sample data/ }).click();
  await page.getByRole('button', { name: 'Start with my own data' }).first().click();
  await expect(dialogOf(page).getByRole('button', { name: /^Start fresh/ })).toBeEnabled();
  await dialogOf(page)
    .getByRole('button', { name: /^Start fresh/ })
    .click();
  await expect(dialogOf(page)).toHaveCount(0);
  const { accounts, transactionCount } = await read(page);
  expect([accounts, transactionCount]).toEqual([[], 0]);
  const post = await page.request.post('/api/budgets', { data: { currency: 'EUR', month: '2026-10' } });
  expect(await post.text()).toContain('250');
});

test('the sample’s own dialog says so as well', async ({ page }) => {
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Start with my own data' }).first().click();
  await expect(dialogOf(page).getByRole('button', { name: /^Start fresh/ })).toBeEnabled();
  await noteElsewhere(page, 'Typed elsewhere');
  const fresh = dialogOf(page).getByRole('button', { name: /^Start fresh/ });
  await fresh.click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText(CHANGED);
  // A row of a sample account changed after that: the dialog reads the rows again too.
  const [row] = (await (await page.request.post('/api/transactions', { data: { accountId: 'cash' } })).json()).rows;
  const details = { id: row.id, note: 'Changed elsewhere' };
  expect((await page.request.post('/api/transactions/details', { data: details })).ok()).toBeTruthy();
  await page.reload();
  await page.getByRole('button', { name: 'Start with my own data' }).first().click();
  await expect(dialogOf(page).getByRole('button', { name: /^Start fresh/ })).toBeEnabled();
  await expect(fresh).toBeEnabled();
  expect(
    (await page.request.post('/api/transactions/details', { data: { id: row.id, note: 'Again' } })).ok(),
  ).toBeTruthy();
  await fresh.click();
  await expect(dialogOf(page).getByRole('alert')).toHaveText(CHANGED);
  await fresh.click();
  await expect(dialogOf(page)).toHaveCount(0);
  const saved = await read(page);
  expect([saved.demo, saved.accounts.map(a => a.id)]).toEqual([false, []]);
});

test('“Explore with sample data” pressed in a page that still shows an empty workspace keeps the real data', async ({
  page,
}) => {
  await load(page, []);
  await page.goto('/#/overview');
  const explore = page.getByRole('button', { name: /Explore with sample data/ });
  await expect(explore).toBeVisible();
  await add(page, account('real'));
  await explore.click();
  await expect(page.locator('.hero-value')).toContainText('1,000');
  const saved = await read(page);
  expect([saved.demo, saved.accounts.map(a => a.id)]).toEqual([false, ['real']]);

  // On an empty one it loads, and a second page pressing it gets the one that is there.
  await load(page, []);
  await page.reload();
  await explore.click();
  await expect(page.getByRole('button', { name: 'Start with my own data' }).first()).toBeVisible();
  expect((await read(page)).demo).toBe(true);
});

test('an account being typed when the sample is loaded in another page isn’t put into it, nor lost', async ({
  page,
}) => {
  await load(page, []);
  await page.goto('/#/overview');
  await page.getByRole('button', { name: /^Add what isn.t online/ }).click();
  const dialog = dialogOf(page);
  await dialog.getByRole('button', { name: /^Bank or cash/ }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Typed here');
  await dialog.getByLabel('Value', { exact: true }).fill('12');
  expect((await page.request.post('/api/workspace/sample/load', { data: {} })).ok()).toBeTruthy();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'The sample was loaded or left elsewhere meanwhile. Nothing was saved.',
  );
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Typed here');
  expect((await read(page)).accounts.map(a => a.name)).not.toContain('Typed here');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start with my own data' }).first()).toBeVisible();
});

test('dropping a connected account takes only the rows the page read with it', async ({ page }) => {
  await load(page, []);
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/sources/${path}`, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const credentials = { apiKey: 'synthetic-public', userKey: 'synthetic-private' };
  const { id: connectionId } = await post('connect', { providerId: 'etoro', label: 'Dropped broker', credentials });
  const { id: previewId } = await post('preview', { connectionId });
  await post('apply', { connectionId, previewId, accountId: 'new', fxMode: 'auto' });
  const [linked] = (await read(page)).accounts;
  await page.goto('/#/assets');
  await accountAction(page, linked.name, 'Edit');
  const dialog = dialogOf(page);
  await dialog.getByRole('button', { name: 'Remove from Olvos…', exact: true }).click();
  const confirm = dialog.getByRole('button', { name: 'Delete', exact: true });
  await expect(confirm).toBeEnabled();
  const text = 'Date,Description,Amount\n2026-10-02,SYNTHETIC SHOP,-12.40\n';
  const imported = await page.request.post('/api/import/commit', {
    data: { name: 'x.csv', text, accountId: linked.id },
  });
  expect((await imported.json()).added).toBe(1);
  await confirm.click();
  await expect(dialog.getByRole('alert').first()).toHaveText(CHANGED);
  expect(await ids(page)).toEqual([linked.id]);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect(await ids(page)).toEqual([]);
});

test('removing a source with its accounts doesn’t take one it gained meanwhile', async ({ page }) => {
  await load(page, []);
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/sources/${path}`, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const credentials = { apiKey: 'synthetic-public', userKey: 'synthetic-private' };
  const { id: connectionId } = await post('connect', { providerId: 'etoro', label: 'Example broker', credentials });
  const { id: previewId } = await post('preview', { connectionId });
  await post('apply', { connectionId, previewId, accountId: 'new', fxMode: 'auto' });
  await page.goto('/#/sources');
  await page
    .getByRole('button', { name: /Example broker/ })
    .last()
    .click();
  await page.getByRole('menuitem', { name: /^Remove/ }).click();
  const dialog = dialogOf(page);
  const [first] = (await read(page)).accounts;
  // As a sync leaves it: a page can't link an account to a source.
  const gained = {
    ...account('gained', { kind: 'Investments' }),
    source: { ...(first.source as object), externalAccountId: 'another' },
  };
  await loadWorkspace(page, { version: 1, demo: false, accounts: [first, gained], transactions: [] });
  await dialog.getByRole('checkbox', { name: /the 1 linked account,/ }).check();
  await dialog.getByRole('button', { name: 'Remove source', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText(CHANGED);
  expect((await ids(page)).length).toBe(2);
  await expect(dialog.getByRole('checkbox', { name: /the 2 linked accounts,/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Remove source', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await ids(page)).toEqual([]);
});
