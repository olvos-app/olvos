// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A mobile transaction task works even when the user arranged that section out of view.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page, test } from './clock';
import { cashFlowAction, chooseView } from './controls';
import { fitsWidth, loadWorkspace } from './setup';

test('find a transaction reveals hidden activity and focuses search', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  expect(
    await page
      .getByRole('heading', { name: 'Transactions', exact: true })
      .evaluate(el => el.getBoundingClientRect().top),
  ).toBeLessThan(
    await page.getByRole('heading', { name: 'By month', exact: true }).evaluate(el => el.getBoundingClientRect().top),
  );
  await chooseView(page, 'Coming up');
  await expect(page.getByRole('textbox', { name: 'Search transactions', exact: true })).toHaveCount(0);
  await cashFlowAction(page, 'Find a transaction');
  const search = page.getByRole('textbox', { name: 'Search transactions', exact: true });
  await expect(search).toBeFocused();
  await search.fill('groceries');
  await expect(page.locator('.cash-transactions tbody tr')).not.toHaveCount(0);
  await expect(page.locator('.cash-transactions tbody:not(.held-shape *)')).not.toContainText('Salary');
  await expect(page.getByRole('heading', { name: 'Cash forecast', exact: true })).toBeVisible();
  expect(await page.locator('.cash-transactions > .toolbar').evaluate(el => getComputedStyle(el).position)).toBe(
    'sticky',
  );
  expect(await fitsWidth(page)).toBeTruthy();
});

test('original movement is readable separately from transaction editing', async ({ page }) => {
  const workspace = demoWorkspace();
  const transaction = workspace.transactions.find(t => t.kind === 'Expense');
  if (!transaction) throw Error('Synthetic expense missing');
  const date = new Date().toISOString().slice(0, 10);
  await loadWorkspace(page, {
    ...workspace,
    transactions: [
      {
        ...transaction,
        date,
        description: 'Source evidence example',
        sourceEvidence: { externalId: 'proof-1', date, dateBasis: 'booking', currency: 'EUR', amount: '-12.34' },
      },
    ],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await cashFlowAction(page, 'Find a transaction');
  await page.getByRole('textbox', { name: 'Search transactions', exact: true }).fill('Source evidence example');
  await page.getByRole('button', { name: 'Source evidence example', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Source evidence example', exact: true });
  await dialog.getByText('Original source movement', { exact: true }).click();
  await expect(dialog).toContainText('Booking date');
  await expect(dialog).toContainText('Kept separately from categories, splits and notes');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
});

/** Everyday spending over more than one page, and enough of it in one category for the list to have more than one. */
async function manyTransactions(page: Page) {
  const workspace = demoWorkspace();
  const expense = workspace.transactions.find(t => t.kind === 'Expense')!;
  const extra = Array.from({ length: 90 }, (_, i) => ({
    ...expense,
    id: `many-${i}`,
    externalId: `many-${i}`,
    date: `2026-10-${String(1 + (i % 19)).padStart(2, '0')}`,
    description: i % 3 ? `Shop ${i}` : `Cafe ${i}`,
    category: i % 3 ? 'Shopping' : 'Groceries',
    amount: '5.00',
  }));
  await loadWorkspace(page, { ...workspace, transactions: [...workspace.transactions, ...extra] });
}

test('choosing a category brings its transactions into view on page one', async ({ page }) => {
  await manyTransactions(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await page.reload();
  await chooseView(page, 'Transactions');
  const heading = page.getByRole('heading', { name: 'Transactions', exact: true });
  const search = page.getByRole('textbox', { name: 'Search transactions', exact: true });
  // On a phone the pages are turned under the list.
  const pages = page.getByRole('navigation', { name: 'Transactions pages bottom', exact: true });
  for (let i = 0; i < 2; i++) await pages.getByRole('button', { name: 'Next transactions page' }).click();
  await expect(pages).toContainText('Page 3 of');
  // By keyboard and by touch alike, from the category's row far below the list.
  const groceries = page.locator('.category-list .legend-row').filter({ hasText: 'Groceries' });
  for (const how of ['key', 'press']) {
    await groceries.scrollIntoViewIfNeeded();
    if (how === 'key') {
      await groceries.focus();
      await page.keyboard.press('Enter');
    } else {
      await groceries.click();
    }
    await expect(page.getByRole('button', { name: 'Show all categories, not only Groceries' })).toBeVisible();
    await expect(search).toBeInViewport();
    await expect(heading).toBeInViewport();
    // The heading, not the field, so no keyboard covers the results.
    await expect(heading).toBeFocused();
    await expect(pages).toContainText('Page 1 of');
    await expect(page.locator('.cash-transactions span[role=status]')).toContainText(/^\d+ transactions found$/);
    // Again on the same category clears it.
    await groceries.click();
    await expect(search).toHaveValue('');
  }
});

test('the palette’s transaction search shows its results although a view hides the list, and leaves that view as it is', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Coming up');
  const list = page.locator('.cash-transactions');
  await expect(list).toHaveCount(0);
  const saved = () =>
    page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /layout/i.test(k))));
  const before = await saved();
  expect(before).toContain('ahead');
  const look = async (words: string) => {
    await page
      .getByRole('button', { name: /^Search/ })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByLabel('Search pages, accounts and settings').fill(words);
    await page.getByRole('option', { name: /Search transactions for/ }).click();
  };
  await page.goto('/#/overview');
  for (const words of ['Supermarket', 'Salary']) {
    await look(words);
    await expect(page.getByRole('textbox', { name: 'Search transactions', exact: true })).toHaveValue(words);
    await expect(list.getByRole('heading', { name: 'Transactions', exact: true })).toBeInViewport();
    await expect(list.locator('tbody tr').first()).toContainText(words);
    await expect(page.getByRole('combobox', { name: 'Page view', exact: true })).toContainText('Coming up');
  }
  // The same words again, after scrolling away, come back to the results: also when the step back the palette takes as
  // it closes (and the old place the browser restores with it) lands after the page has settled.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const go = window.history.go.bind(window.history);
    window.history.go = steps =>
      void window.setTimeout(() => {
        go(steps);
        window.setTimeout(() => document.body.setAttribute('data-landed', ''), 250);
      }, 300);
  });
  await look('Salary');
  await expect(page.locator('body')).toHaveAttribute('data-landed', '');
  await expect(list.getByRole('heading', { name: 'Transactions', exact: true })).toBeInViewport();
  expect(await saved()).toBe(before);
  // Elsewhere and back: the view is what it was.
  await page.goto('/#/overview');
  await page.goto('/#/cash-flow');
  await expect(page.getByRole('combobox', { name: 'Page view', exact: true })).toContainText('Coming up');
  await expect(list).toHaveCount(0);
});

for (const leave of ['Back', 'another navigation'] as const) {
  test(`a search’s landing ends with ${leave}: nothing scrolls back to it`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/cash-flow');
    await page.reload();
    await chooseView(page, 'Spending');
    await page
      .getByRole('button', { name: /^Search/ })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByLabel('Search pages, accounts and settings').fill('Salary');
    // Chosen without a press afterwards, as the page itself would go on.
    await page.getByRole('option', { name: /Search transactions for/ }).click();
    const list = page.locator('.cash-transactions');
    await expect(list.getByRole('heading', { name: 'Transactions', exact: true })).toBeInViewport();
    if (leave === 'Back') await page.evaluate(() => history.back());
    else await page.evaluate(() => (location.hash = '#/cash-flow?month=1'));
    await expect(page).not.toHaveURL(/q=Salary/);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      // A card above still loading: the page grows under the person.
      const card = document.createElement('div');
      card.style.height = '300px';
      document.body.append(card);
    });
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}

test('until a landing’s results are here, the last ones are neither shown nor acted on', async ({ page }) => {
  await manyTransactions(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Transactions');
  const list = page.locator('.cash-transactions');
  const search = page.getByRole('textbox', { name: 'Search transactions', exact: true });
  const rows = list.locator('tbody tr:not(.held-shape *)');
  await search.fill('Salary');
  await expect(list.locator('span[role=status]')).toContainText(/found/);
  await expect(rows.first()).toContainText('Salary');
  let answer = () => {};
  const wait = new Promise<void>(resolve => (answer = resolve));
  let fail = true;
  await page.route('**/api/transactions', async route => {
    if (route.request().postDataJSON()?.category !== 'Groceries') return route.fallback();
    await wait;
    await (fail ? route.fulfill({ status: 500, json: { error: 'down' } }) : route.continue());
  });
  await page.locator('.category-list .legend-row').filter({ hasText: 'Groceries' }).click();
  await expect(page.getByRole('button', { name: 'Show all categories, not only Groceries' })).toBeVisible();
  const nothing = async () => {
    await expect(rows).toHaveCount(0);
    await expect(list.getByRole('button', { name: /^Export/ })).toHaveCount(0);
    await expect(list.locator('.empty')).toHaveCount(0);
    for (const turn of await list.getByRole('button', { name: /transactions page$/ }).all()) {
      await expect(turn).toBeDisabled();
    }
    await expect(list.locator('.table-count').first()).toHaveText('…');
  };
  await nothing();
  await page.waitForTimeout(400);
  await nothing();
  // A failure is said, still without the last rows, and can be tried again.
  answer();
  const again = list.getByRole('button', { name: /^Retry/ });
  await expect(again).toBeVisible();
  await nothing();
  fail = false;
  await again.click();
  await expect(rows.first()).toBeVisible();
  await expect(list.locator('span[role=status]')).toContainText(/transactions found/);
  await expect(rows.filter({ hasText: 'Salary' })).toHaveCount(0);
  // Turning the page is no landing: the page before stays until the next is here.
  await page.unrouteAll();
  await page.route('**/api/transactions', async route => {
    if (route.request().postDataJSON()?.page !== 1) return route.fallback();
    await new Promise(resolve => setTimeout(resolve, 800));
    await route.continue();
  });
  await list.getByRole('button', { name: 'Next transactions page' }).first().click();
  await expect(list.locator('.table-wrap.updating')).toBeVisible();
  await expect(rows.first()).toBeVisible();
});

for (const leave of ['Back', 'another account'] as const) {
  test(`a revealed list goes with the address it was for, by ${leave}, and focus stays on something visible`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/cash-flow');
    await page.reload();
    await chooseView(page, 'Coming up');
    const list = page.locator('.cash-transactions');
    const heading = list.getByRole('heading', { name: 'Transactions', exact: true });
    const visible = () =>
      page.evaluate(() => {
        const at = document.activeElement!;
        return at !== document.body && at.getClientRects().length > 0 && Boolean(at.closest('#main-content, header'));
      });
    await page
      .getByRole('button', { name: /^Search/ })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByLabel('Search pages, accounts and settings').fill('Salary');
    await page.getByRole('option', { name: /Search transactions for/ }).click();
    await expect(heading).toBeFocused();
    if (leave === 'Back') {
      await page.goBack();
    } else {
      const account = demoWorkspace().accounts.find((a: { kind: string }) => a.kind === 'Cash')!;
      await page.evaluate(id => (location.hash = `#/cash-flow/${encodeURIComponent(id)}`), account.id);
    }
    await expect(page).not.toHaveURL(/q=Salary/);
    await expect(list).toHaveCount(0);
    await expect.poll(visible).toBe(true);
    await expect(page.getByRole('combobox', { name: 'Page view', exact: true })).toContainText('Coming up');
    if (leave === 'Back') {
      // Forward is that address again: the list is back.
      await page.goForward();
      await expect(heading).toBeFocused();
    }
  });
}

test('leaving a landing gives the focus back to what was pressed', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Transactions');
  await page.evaluate(() => (location.hash = '#/cash-flow?month=1'));
  const groceries = page.locator('.category-list .legend-row').filter({ hasText: 'Groceries' });
  await groceries.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Transactions', exact: true })).toBeFocused();
  await page.goBack();
  await expect(groceries).toBeFocused();
});

test('a link to a section one account’s page doesn’t have opens the page, and asks nothing again and again', async ({
  page,
}) => {
  const workspace = demoWorkspace();
  await loadWorkspace(page, workspace);
  // How often the page looks for the section it was sent to.
  await page.addInitScript(() => {
    const find = document.getElementById.bind(document);
    (window as unknown as { looked: number }).looked = 0;
    document.getElementById = (id: string) => {
      if (id === 'cash-flow-budgets') (window as unknown as { looked: number }).looked++;
      return find(id);
    };
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Transactions');
  const account = workspace.accounts.find((a: { kind: string }) => a.kind === 'Cash')!;
  await page.evaluate(id => (location.hash = `#/cash-flow/${encodeURIComponent(id)}?section=budgets`), account.id);
  await expect(page.getByRole('heading', { level: 1, name: account.name })).toBeVisible();
  await page.waitForTimeout(500);
  const looked = () => page.evaluate(() => (window as unknown as { looked: number }).looked);
  const before = await looked();
  await page.waitForTimeout(1000);
  expect((await looked()) - before).toBeLessThan(5);
  await expect(page.locator('#cash-flow-budgets')).toHaveCount(0);
});

test('a description of one long word wraps, so every column of the table stays in view', async ({ page }) => {
  const workspace = demoWorkspace();
  const latest = [...workspace.transactions].sort((a, b) => b.date.localeCompare(a.date))[0];
  latest.description = 'X'.repeat(290);
  delete latest.merchant;
  await loadWorkspace(page, workspace);
  // Wide and narrow, by mouse and by touch (a tablet held sideways shows the chips' pencils).
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/cash-flow');
    await chooseView(page, 'Everything');
    const wrap = page.locator('.cash-transactions .table-wrap');
    await expect(wrap.getByRole('button', { name: latest.description })).toBeVisible();
    expect(await wrap.evaluate(el => el.scrollWidth - el.clientWidth), `${width} px`).toBeLessThanOrEqual(1);
  }
});

test('a search typed into the transactions stays through a reload of the tab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/cash-flow');
  await chooseView(page, 'Everything');
  const search = page.getByRole('textbox', { name: 'Search transactions', exact: true });
  await search.fill('salary');
  await expect(page.locator('.cash-transactions tbody:not(.held-shape *)')).toContainText('Salary');
  await expect(page.locator('.cash-transactions tbody:not(.held-shape *)')).not.toContainText('Groceries');
  await page.reload();
  await expect(search).toHaveValue('salary');
  await expect(page.locator('.cash-transactions tbody:not(.held-shape *)')).toContainText('Salary');
  await expect(page.locator('.cash-transactions tbody:not(.held-shape *)')).not.toContainText('Groceries');
  await search.fill('');
  await page.reload();
  await expect(search).toHaveValue('');
});

for (const width of [1440, 390]) {
  test(`the transactions toolbar holds right under what is above it at ${width}px, with nothing showing through`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/cash-flow');
    const toolbar = page.locator('.cash-transactions > .toolbar');
    await expect(toolbar).toBeVisible();
    await toolbar.evaluate(node => window.scrollBy(0, node.getBoundingClientRect().top + 400));
    await page.waitForTimeout(300);
    const top = await toolbar.evaluate(node => node.getBoundingClientRect().top);
    const above = await page.evaluate(() => {
      const bar = document.querySelector('.topbar');
      return bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().bottom : 0;
    });
    expect(Math.abs(top - above)).toBeLessThan(1.5);
    const paint = await toolbar.evaluate(node => {
      const { backgroundColor, opacity } = getComputedStyle(node);
      return { backgroundColor, opacity };
    });
    // Without an alpha, the browser writes a solid colour as rgb().
    expect(paint).toEqual({ backgroundColor: expect.stringMatching(/^rgb\(/), opacity: '1' });
  });
}

test('transaction details: split a payment, tag it, and find it by tag', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Reads a table column hidden on phones');
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const row = {
    id: 'shop',
    accountId: 'bank',
    date: '2026-10-05',
    description: 'QORVEX MARKET',
    amount: '100.00',
    kind: 'Expense',
    category: 'Groceries',
  };
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: [row] },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await page.getByRole('button', { name: 'QORVEX MARKET' }).click();
  const dialog = page.getByRole('dialog', { name: 'QORVEX MARKET' });
  await dialog.getByRole('button', { name: 'Split across categories' }).click();
  await dialog.getByRole('textbox', { name: 'Part 1 amount' }).fill('70');
  await expect(dialog.getByText(/left to assign/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Part 2 category' }).click();
  await page.getByRole('option', { name: 'Health', exact: true }).click();
  // The closing list hands the focus back to its button: typed before that, the first key would go there.
  await expect(dialog.getByRole('combobox', { name: 'Part 2 category' })).toBeFocused();
  // Typed key by key, half-typed text stays as it is ("." is not rewritten) and a decimal comma counts.
  const second = dialog.getByRole('textbox', { name: 'Part 2 amount' });
  await second.pressSequentially('.');
  await expect(second).toHaveValue('.');
  await second.fill('');
  await dialog.getByRole('textbox', { name: 'Part 1 amount' }).fill('69.5');
  await second.pressSequentially('30,5');
  await expect(second).toHaveValue('30,5');
  await expect(dialog.getByText('Adds up to the whole amount.')).toBeVisible();
  await dialog.getByLabel('Tags').fill('Island trip');
  await dialog.getByRole('textbox', { name: 'Note' }).fill('Shared shop');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('td.hide-sm').getByText(/Split \(2\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Island trip' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Search transactions' })).toHaveValue('Island trip');
  await expect(page.getByRole('button', { name: 'QORVEX MARKET' })).toBeVisible();
});

test('export: a filtered list downloads as CSV', async ({ page }) => {
  const account = {
    id: 'bank',
    name: 'Everyday',
    institution: 'Example Bank',
    kind: 'Cash',
    currency: 'EUR',
    amount: '500.00',
    asOf: '2026-10-20',
    fx: '1',
    fxDate: '2026-10-20',
  };
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const rows = ['Corner Cafe', 'Book Shop'].map((description, i) => ({
    id: `e${i}`,
    accountId: 'bank',
    date: day,
    description,
    amount: '5.00',
    kind: 'Expense',
    category: 'Groceries',
  }));
  const saved = await page.request.post(`/api/workspace`, {
    data: { version: 1, demo: false, accounts: [account], transactions: rows },
  });
  expect(saved.ok()).toBeTruthy();
  await page.goto('/#/cash-flow');
  await page.getByRole('textbox', { name: 'Search transactions' }).fill('Cafe');
  await expect(page.getByRole('cell', { name: /Book Shop/ })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export this list as CSV' }).click();
  const file = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of file) chunks.push(chunk as Buffer);
  const csv = Buffer.concat(chunks).toString();
  expect(csv).toContain('Corner Cafe');
  expect(csv).not.toContain('Book Shop');
});
