// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Why net worth changed: the hero's change badge opens a bridge between the chart's two days, by part and by cause,
// as a bottom sheet on a phone and a dialog on a wide screen.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { loadWorkspace } from './setup';

const account = (id: string, kind: string, amount: string, asOf: string, first?: string) => ({
  id,
  name: `Sample ${id}`,
  institution: 'Manual valuation',
  kind,
  currency: 'EUR',
  amount,
  fx: '1',
  asOf,
  fxDate: asOf,
  ...(first ? { valuations: [{ date: '2026-09-01', amount: first }] } : {}),
});
const row = (id: string, accountId: string, kind: string, amount: string, date: string, extra = {}) => ({
  id,
  accountId,
  date,
  description: `Sample ${id}`,
  amount,
  kind,
  category: kind === 'Transfer' ? 'Internal transfer' : kind === 'Income' ? 'Salary' : 'Housing',
  ...extra,
});

// Every value recorded from 1 Sep, so the chart starts the day before: cash +1000 (salary in, rent out, 300 moved
// between the two cash accounts), the flat revalued +10000 and 500 of the loan paid down. All of it is explained.
function workspace({ bank = '2700.00', wallet = false } = {}) {
  return {
    version: 1,
    demo: false,
    accounts: [
      account('bank', 'Cash', bank, '2026-10-10', '2000.00'),
      account('savings', 'Cash', '5300.00', '2026-10-10', '5000.00'),
      account('flat', 'Property', '210000.00', '2026-10-01', '200000.00'),
      account('loan', 'Debt', '49500.00', '2026-10-01', '50000.00'),
      ...(wallet ? [account('wallet', 'Cash', '100.00', '2026-10-05')] : []),
    ],
    transactions: [
      row('salary', 'bank', 'Income', '1500.00', '2026-09-15'),
      row('rent', 'bank', 'Expense', '500.00', '2026-09-20'),
      row('out', 'bank', 'Transfer', '300.00', '2026-10-01', { originalKind: 'Expense', linkedTo: 'in' }),
      row('in', 'savings', 'Transfer', '300.00', '2026-10-01', { originalKind: 'Income', linkedTo: 'out' }),
      row('waiting', 'bank', 'Expense', '75.00', '2026-10-12', { pending: true }),
    ],
  };
}

async function openWhy(page: Page, data: ReturnType<typeof workspace>) {
  await loadWorkspace(page, data);
  await page.goto('/#/overview');
  const trigger = page.getByRole('button', { name: /^Why net worth changed: / });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Why net worth changed' });
  await expect(sheet.getByRole('heading', { name: 'Why net worth changed' })).toBeVisible();
  return { trigger, sheet };
}

const line = (sheet: ReturnType<Page['getByRole']>, name: string) =>
  sheet.locator('.explain-row').filter({ has: sheet.page().getByText(name, { exact: true }) });

test('the change opens a bridge that adds up, with a transfer between own accounts netting to zero', async ({
  page,
}) => {
  const { trigger, sheet } = await openWhy(page, workspace());
  await expect(line(sheet, 'Start')).toContainText('€157,000.00');
  await expect(line(sheet, 'End')).toContainText('€168,500.00');
  await expect(line(sheet, 'Cash')).toContainText('+€1,000.00');
  await expect(line(sheet, 'Money in')).toContainText('+€1,500.00');
  // The pending payment never counts.
  await expect(line(sheet, 'Money out')).toContainText('-€500.00');
  await expect(line(sheet, 'Other assets')).toContainText('+€10,000.00');
  await expect(line(sheet, 'New values')).toContainText('+€10,000.00');
  await expect(line(sheet, 'Debts')).toContainText('+€500.00');
  await expect(line(sheet, 'Paid down')).toContainText('+€500.00');
  // The two sides of the transfer cancel: no row for them, nothing unexplained, no gap.
  await expect(sheet.getByText('Between your accounts', { exact: true })).toHaveCount(0);
  await expect(sheet.getByText('Unexplained change', { exact: true })).toHaveCount(0);
  await expect(sheet.locator('.why-gaps')).toHaveCount(0);
  const box = await sheet.boundingBox();
  const viewport = page.viewportSize()!;
  if (viewport.width <= 600) {
    // A bottom sheet on a phone: full width, resting on the bottom edge, nothing scrolling sideways.
    expect(Math.round(box!.width)).toBe(viewport.width);
    expect(Math.round(box!.y + box!.height)).toBe(viewport.height);
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  } else {
    expect(box!.width).toBeLessThan(viewport.width);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('what the records do not explain shows as unexplained change', async ({ page }) => {
  // The bank ends 50 lower than its movements say.
  const { sheet } = await openWhy(page, workspace({ bank: '2650.00' }));
  await expect(line(sheet, 'Cash')).toContainText('+€950.00');
  await expect(line(sheet, 'Unexplained change')).toContainText('-€50.00');
});

test('an account without history before the start shows the gap, not a made-up number', async ({ page }) => {
  // A balance kept by hand since 5 Oct, on a chart starting 31 Aug. Estimating missing history: the bridge names
  // the gap instead of a made-up number. Without it, those days aren't drawn at all.
  expect(
    (await page.request.post('/api/preferences', { data: { values: { 'olvos-estimate-history': 'on' } } })).ok(),
  ).toBeTruthy();
  const { sheet } = await openWhy(page, workspace({ wallet: true }));
  await expect(sheet.locator('.why-gaps')).toContainText('Cash: known from');
  await expect(sheet.getByText('Unexplained change', { exact: true })).toHaveCount(0);
  await expect(line(sheet, 'Money in')).toContainText('+€1,500.00');
  // The causes known add up to Cash's change here, so nothing is shown as outside the history.
  await expect(sheet.getByText('Before the known history, or outside it', { exact: true })).toHaveCount(0);
});

test('hidden amounts stay hidden in the trigger and the bridge', async ({ page }) => {
  await loadWorkspace(page, workspace({ bank: '2650.00' }));
  await page.goto('/#/overview');
  await expect(page.getByRole('button', { name: /^Why net worth changed: / })).toBeVisible();
  await page.keyboard.press('Shift+H');
  const trigger = page.getByRole('button', { name: /^Why net worth changed: / });
  await expect(trigger).not.toHaveAccessibleName(/\d/);
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: 'Why net worth changed' });
  await expect(line(sheet, 'Unexplained change')).toBeVisible();
  await expect(sheet.locator('.explain')).not.toContainText(/\d/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+H');
});

test('on a phone, with motion on, the sheet leaves the way it came, then gives focus back to its opener', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Bottom sheets are a phone layout');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { trigger, sheet } = await openWhy(page, workspace());
  await page.keyboard.press('Escape');
  // Still there for the moment it takes to go, marked as leaving, and a second Escape changes nothing.
  await expect(page.locator('.dialog-backdrop[data-leaving]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('a part whose causes are not all known shows what is not split yet, so its rows still add up', async ({
  page,
}) => {
  // The 300 left the bank for somewhere unnamed: cash rose 400, while what is known of it (in and out) says 1000.
  const data = workspace({ bank: '2400.00' });
  data.accounts = data.accounts.map(a => (a.id === 'savings' ? { ...a, amount: '5000.00' } : a));
  // A transfer with no side named: its direction is unknown, so cash's causes fall short of cash's change.
  data.transactions = data.transactions.map(r =>
    r.id === 'out' ? { ...r, originalKind: undefined, linkedTo: undefined } : r,
  );
  data.transactions = data.transactions.filter(r => r.id !== 'in');
  await openWhy(page, data);
  const sheet = page.getByRole('dialog', { name: 'Why net worth changed' });
  await expect(sheet.getByText('Cash: some transfers have no direction')).toBeVisible();
  const money = (text: string) =>
    Number(
      text
        .replace(/[^\d.,−-]/g, '')
        .replace(/,/g, '')
        .replace('−', '-'),
    );
  const rows = await sheet.locator('.explain-row').evaluateAll(els =>
    els.map(el => ({
      kind: el.className,
      label: el.firstElementChild?.textContent ?? '',
      value: el.lastElementChild?.textContent ?? '',
    })),
  );
  const cash = rows.findIndex(r => r.kind.includes('why-part') && r.label === 'Cash');
  expect(cash).toBeGreaterThanOrEqual(0);
  const children = [];
  for (let i = cash + 1; i < rows.length && rows[i].kind.includes('why-cause'); i++) children.push(rows[i]);
  expect(children.map(c => c.label)).toContain('Not split yet');
  const sum = children.reduce((total, c) => total + money(c.value), 0);
  expect(Math.round(sum * 100)).toBe(Math.round(money(rows[cash].value) * 100));
});

test('another period’s causes never explain the change once the first day moves', async ({ page }) => {
  const { sheet } = await openWhy(page, workspace());
  await expect(line(sheet, 'Money in')).toBeVisible();
  // The history now starts earlier, and its causes can't be read.
  const earlier = workspace();
  for (const a of earlier.accounts) for (const v of a.valuations ?? []) v.date = '2026-08-01';
  await loadWorkspace(page, earlier);
  await page.route('**/api/networth/changes', route =>
    route.fulfill({ status: 500, json: { error: 'Synthetic failure' } }),
  );
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(sheet.getByRole('button', { name: 'Retry causes' })).toBeVisible();
  await expect(line(sheet, 'Money in')).toHaveCount(0);
});
