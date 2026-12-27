// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Pension pots kept by hand: who paid, a pot of its own, and moving a fund into one.
import { expect, test } from './clock';
import { choose as pickChoice } from './controls';
import { EMPTY, fitsWidth, loadWorkspace } from './setup';

test('a pension fund no price service knows: add it by name and ISIN, then keep its value current with new prices', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  await page.goto('/#/investments');
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  await dialog.getByRole('button', { name: 'Can’t find it? Add a fund by name and ISIN' }).click();
  await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Example Pension Fund');
  await dialog.getByRole('textbox', { name: 'ISIN or code' }).fill('gb00 example01');
  await dialog.getByRole('button', { name: 'Use this fund' }).click();
  await expect(dialog).toContainText('GB00EXAMPLE01');
  // No price service has it: its currency starts at the workspace's own, and can be changed before what was paid.
  await expect(dialog.getByRole('combobox', { name: 'Currency' })).toContainText('EUR');
  await dialog.getByRole('combobox', { name: 'Currency' }).click();
  await page.getByRole('option', { name: 'GBP' }).first().click();
  await dialog.getByRole('textbox', { name: 'How many' }).fill('100');
  await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2');
  await dialog.getByRole('button', { name: 'Add holding' }).click();
  await expect(dialog).toHaveCount(0);

  // Later: a new unit price from the provider's statement, picked from what's held by hand.
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  await pickChoice(dialog, 'Held by hand', 'Example Pension Fund');
  await pickChoice(dialog, 'What happened', 'New price');
  await expect(dialog.getByRole('textbox', { name: 'How many' })).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2.5');
  await dialog.getByRole('button', { name: 'Save price' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Example Pension Fund').first()).toBeVisible();
  // 100 units at the new 2.50: the GBP account holds 250 (the page shows it in the reporting currency).
  const accounts = (await (await page.request.get('/api/workspace')).json()).accounts;
  expect(accounts.find((a: { currency: string }) => a.currency === 'GBP').amount).toBe('250.00');
});

test('units bought into a pension say who paid, and the account shows what you and your employer paid in', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  const buy = async (paidBy: string, units: string, fresh: boolean) => {
    await page.getByRole('button', { name: 'Add a holding' }).first().click();
    if (fresh) {
      await dialog.getByRole('button', { name: 'Can’t find it? Add a fund by name and ISIN' }).click();
      await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Example Workplace Pension Fund');
      await dialog.getByRole('textbox', { name: 'ISIN or code' }).fill('GB00EXAMPLE02');
      await dialog.getByRole('button', { name: 'Use this fund' }).click();
      await dialog.getByRole('combobox', { name: 'Currency' }).click();
      await page.getByRole('option', { name: 'GBP' }).first().click();
    } else {
      await pickChoice(dialog, 'Held by hand', 'Example Workplace Pension Fund');
    }
    await pickChoice(dialog, 'Paid in by', paidBy);
    await dialog.getByRole('textbox', { name: 'How many' }).fill(units);
    await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2');
    await dialog.getByRole('button', { name: 'Add holding' }).click();
    await expect(dialog).toHaveCount(0);
  };
  await buy('Me', '100', true);
  await buy('My employer', '50', false);
  // Selling has no payer, so the choice is only offered for a buy.
  await page.getByRole('button', { name: 'Add a holding' }).first().click();
  await pickChoice(dialog, 'Held by hand', 'Example Workplace Pension Fund');
  await pickChoice(dialog, 'What happened', 'Sold');
  await expect(dialog.getByRole('group', { name: 'Paid in by' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const accounts = (await (await page.request.get('/api/workspace')).json()).accounts;
  const pension = accounts.find((a: { currency: string }) => a.currency === 'GBP');
  await page.goto(`/#/investments/${pension.id}`);
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Paid in', exact: true }) });
  // Shown in the reporting currency: you paid twice what your employer did, whatever the rate.
  const amount = async (label: string) =>
    Number(
      (
        await card
          .locator('li')
          .filter({ has: page.getByText(label, { exact: true }) })
          .locator('strong')
          .innerText()
      ).replace(/[^\d.]/g, ''),
    );
  await expect.poll(() => amount('By you')).toBeGreaterThan(0);
  expect(await amount('By you')).toBeCloseTo((await amount('By your employer')) * 2, 2);
  await expect(card.locator('li').filter({ hasText: 'Not said' })).toHaveCount(0);
  await expect.poll(() => fitsWidth(page)).toBe(true);
  // A payer with a buy in a currency with no rate reads unknown, never zero, and the card says why.
  await page.route('**/api/insights*', async route => {
    const response = await route.fetch();
    const body = await response.json();
    const paid = body.accounts?.[pension.id]?.paidIn;
    if (paid) Object.assign(paid, { employer: null, missing: { you: 0, employer: 1, unsaid: 0 } });
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  const employer = card.locator('li').filter({ has: page.getByText('By your employer', { exact: true }) });
  await expect(employer.locator('strong')).toHaveText('—');
  await expect(employer.getByLabel('Unknown')).toBeVisible();
  await expect(card).toContainText(
    '1 buy is in a currency with no exchange rate, so the total it belongs to is unknown.',
  );
});

test('a pension pot is named once and becomes an account of its own; later buys choose it', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/investments');
  const dialog = page.getByRole('dialog', { name: 'Add a holding' });
  const pot = dialog.getByRole('combobox', { name: 'Pension pot' });
  const buy = async (choose: () => Promise<void>, fresh: boolean) => {
    await page.getByRole('button', { name: 'Add a holding' }).first().click();
    if (fresh) {
      await dialog.getByRole('button', { name: 'Can’t find it? Add a fund by name and ISIN' }).click();
      await dialog.getByRole('textbox', { name: 'Fund name' }).fill('Example Pot Fund');
      await dialog.getByRole('textbox', { name: 'ISIN or code' }).fill('GB00EXAMPLE09');
      await dialog.getByRole('button', { name: 'Use this fund' }).click();
      await dialog.getByRole('combobox', { name: 'Currency' }).click();
      await page.getByRole('option', { name: 'GBP' }).first().click();
    } else {
      await pickChoice(dialog, 'Held by hand', 'Example Pot Fund');
    }
    await dialog.getByRole('textbox', { name: 'How many' }).fill('10');
    await dialog.getByRole('textbox', { name: 'Price per unit' }).fill('2');
    await choose();
    await dialog.getByRole('button', { name: 'Add holding' }).click();
    await expect(dialog).toHaveCount(0);
  };
  // The first buy names a new pot; an empty name is asked for, not saved.
  await buy(async () => {
    await pot.click();
    await page.getByRole('option', { name: 'A new pot' }).click();
    await dialog.getByRole('button', { name: 'Add holding' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Name the new pension pot.');
    await dialog.getByRole('textbox', { name: 'Pot name' }).fill('Example workplace pension');
  }, true);
  // The next buy picks it from the list, and one with no pot goes to the account added by hand.
  await buy(async () => {
    await pot.click();
    await page.getByRole('option', { name: 'Example workplace pension' }).click();
  }, false);
  await buy(async () => {
    await expect(pot).toContainText('None: added by hand');
  }, false);
  const accounts: { name: string; amount: string }[] = (await (await page.request.get('/api/workspace')).json())
    .accounts;
  expect(accounts.map(a => [a.name, a.amount]).sort()).toEqual([
    ['Added by hand', '20.00'],
    ['Example workplace pension', '40.00'],
  ]);
  await expect.poll(() => fitsWidth(page)).toBe(true);
});

test('a fund kept by hand moves into a pension pot after a preview of what moves, its total unchanged', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  for (const [quantity, date, contributor] of [
    [10, '2026-01-10', 'you'],
    [5, '2026-02-10', 'employer'],
  ] as const) {
    const added = await page.request.post('/api/holdings/add', {
      data: {
        symbol: 'GB00EXAMPLE11',
        name: 'Example Move Fund',
        assetClass: 'Fund',
        currency: 'GBP',
        quantity,
        price: 2,
        date,
        contributor,
      },
    });
    expect(added.ok()).toBeTruthy();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Move Fund/ })
    .first()
    .click();
  await pickChoice(page, 'Holding sections', /^Held in \d+ source/);
  await page.getByRole('button', { name: 'Move into a pension pot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move into a pension pot' });
  // What moves is shown first: the entries, units, what was paid in and by whom.
  await expect(dialog).toContainText('2 buys');
  await expect(dialog).toContainText('15');
  await expect(dialog).toContainText('1 by you, 1 by your employer');
  await dialog.getByRole('textbox', { name: 'Pot name' }).fill('Example workplace pension');
  await expect.poll(() => fitsWidth(page)).toBe(true);
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const accounts: { name: string; amount: string }[] = (await (await page.request.get('/api/workspace')).json())
    .accounts;
  expect(accounts.map(a => [a.name, a.amount]).sort()).toEqual([
    ['Added by hand', '0.00'],
    ['Example workplace pension', '30.00'],
  ]);
});

test('after a refused move whose fresh preview fails to load, Move stays off and the chosen pot stays', async ({
  page,
}) => {
  await loadWorkspace(page, EMPTY);
  const fund = { name: 'Example Stale Fund', assetClass: 'Fund', currency: 'GBP', quantity: 2, price: 2 };
  await page.request.post('/api/holdings/add', {
    data: { ...fund, symbol: 'GB00EXAMPLE22', date: '2026-01-10' },
  });
  await page.request.post('/api/holdings/add', {
    data: {
      ...fund,
      symbol: 'GB00EXAMPLE33',
      name: 'Example Pot Fund',
      date: '2026-01-10',
      pot: { name: 'Example pot' },
    },
  });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Stale Fund/ })
    .first()
    .click();
  await pickChoice(page, 'Holding sections', /^Held in \d+ source/);
  await page.getByRole('button', { name: 'Move into a pension pot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move into a pension pot' });
  await expect(dialog).toContainText('1 buy');
  // A new pot, picked by the person, over the pot offered first.
  await dialog.getByRole('combobox', { name: 'Pension pot' }).click();
  await page.getByRole('option', { name: 'A new pot' }).click();
  await dialog.getByRole('textbox', { name: 'Pot name' }).fill('Example new pot');
  await page.route('**/api/holdings/move', route =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Changed since you looked.' }),
    }),
  );
  await page.route('**/api/holdings/move/preview', route => route.fulfill({ status: 500, body: '{}' }));
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(dialog.getByText('Changed since you looked.')).toBeVisible();
  await expect(dialog.getByText(/Couldn’t load/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Move', exact: true })).toBeDisabled();
  await page.unroute('**/api/holdings/move/preview');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog).toContainText('1 buy');
  await expect(dialog.getByRole('textbox', { name: 'Pot name' })).toHaveValue('Example new pot');
});

test('a move whose answer never comes is not sent again, and says to look at the account first', async ({ page }) => {
  await loadWorkspace(page, EMPTY);
  await page.request.post('/api/holdings/add', {
    data: {
      symbol: 'GB00EXAMPLE44',
      name: 'Example Lost Fund',
      assetClass: 'Fund',
      currency: 'GBP',
      quantity: 2,
      price: 2,
      date: '2026-01-10',
    },
  });
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: /Example Lost Fund/ })
    .first()
    .click();
  await pickChoice(page, 'Holding sections', /^Held in \d+ source/);
  await page.getByRole('button', { name: 'Move into a pension pot' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move into a pension pot' });
  await expect(dialog).toContainText('1 buy');
  await dialog.getByRole('textbox', { name: 'Pot name' }).fill('Example pot');
  let sent = 0;
  await page.route('**/api/holdings/move', route => {
    sent += 1;
    return route.abort('connectionreset');
  });
  const move = dialog.getByRole('button', { name: 'Move', exact: true });
  await move.click();
  await expect(dialog).toContainText('couldn’t tell whether the fund moved');
  await expect(move).toBeDisabled();
  await expect(dialog.getByRole('textbox', { name: 'Pot name' })).toHaveCount(0);
  expect(sent).toBe(1);
});
