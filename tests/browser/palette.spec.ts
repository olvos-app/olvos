// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The command palette finds holdings and settings by what they are or do.
import { expect, test } from './clock';
import { openSearch } from './controls';
import { fitsWidth, setUpAssistant } from './setup';

test('the palette opens a holding by its ticker and a setting by what it does', async ({ page }) => {
  await page.goto('/#/overview');
  let palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('aapl');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/investments\/holding\?key=/);
  await expect(page.getByRole('heading', { level: 1, name: /Apple/ })).toBeVisible();
  palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('two-factor');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/settings\/security$/);
  // Every section Settings lists is found, from the same list: ones a separate copy had left out too.
  for (const [words, address] of [
    ['isin', /#\/settings\/securities$/],
    ['inheritance', /#\/settings\/beneficiaries$/],
  ] as const) {
    palette = await openSearch(page);
    await palette.getByLabel('Search pages, accounts and settings').fill(words);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(address);
  }
});

test('the palette searches transactions, records a trade, adds an account and imports a statement', async ({
  page,
}) => {
  await page.goto('/#/overview');
  let palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('groceries');
  await palette.getByRole('option', { name: /Search transactions for “groceries”/ }).click();
  await expect(page).toHaveURL(/#\/cash-flow\?q=groceries/);
  await expect(
    page
      .getByRole('searchbox', { name: 'Search transactions' })
      .or(page.getByRole('textbox', { name: 'Search transactions' })),
  ).toHaveValue('groceries');

  palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('record a buy');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Add a holding' })).toBeVisible();
  await page.keyboard.press('Escape');

  palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('add an account');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Add an account', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('import a statement');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/cash-flow\?import=1/);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('search by voice: a notice first, then what is said becomes the search, without the words around it', async ({
  page,
}) => {
  // The browser's speech recognition, stood in for in this page only: it hears one phrase.
  await page.addInitScript(() => {
    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onresult?.({ results: [Object.assign([{ transcript: 'Open my investments.' }], { isFinal: true })] });
          this.onend?.();
        }, 150);
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.onend?.();
      }
    }
    (window as unknown as Record<string, unknown>).SpeechRecognition = FakeRecognition;
  });
  await page.goto('/#/overview');
  const palette = await openSearch(page);
  await palette.getByRole('button', { name: 'Search by voice' }).click();
  const notice = palette.getByRole('group', { name: 'Search by voice' });
  await expect(notice).toContainText('Olvos never records or keeps it');
  await notice.getByRole('button', { name: 'Use the microphone' }).click();
  await expect(palette.getByLabel('Search pages, accounts and settings')).toHaveValue('investments');
  await expect(page).toHaveURL(/#\/overview/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/investments/);
});

for (const failure of ['insecure-context', 'service-not-allowed', 'not-allowed', 'failed']) {
  test(`voice search explains ${failure} only after an attempt`, async ({ page }) => {
    await page.addInitScript(reason => {
      Object.defineProperty(window, 'isSecureContext', { configurable: true, value: reason !== 'insecure-context' });
      class Recognition {
        onerror: ((event: { error: string }) => void) | null = null;
        onend: (() => void) | null = null;
        start() {
          if (reason === 'failed') throw new Error('Synthetic start failure');
          this.onerror?.({ error: reason });
          this.onend?.();
        }
        abort() {}
      }
      (window as unknown as Record<string, unknown>).SpeechRecognition = Recognition;
    }, failure);
    await page.goto('/#/overview');
    const palette = await openSearch(page);
    const message =
      failure === 'insecure-context'
        ? 'Voice input needs a secure connection.'
        : failure === 'service-not-allowed'
          ? 'The browser’s speech service is unavailable.'
          : failure === 'not-allowed'
            ? 'The browser blocked voice input.'
            : 'Nothing was turned into text.';
    await expect(palette).not.toContainText(message);
    await palette.getByRole('button', { name: 'Search by voice' }).click();
    const notice = palette.getByRole('group', { name: 'Search by voice' });
    await expect(palette).not.toContainText(message);
    await notice.getByRole('button', { name: 'Use the microphone' }).click();
    await expect(palette).toContainText(message);
    await expect(palette.getByLabel('Search pages, accounts and settings')).toBeEditable();
  });
}

test('anything searched can be asked of the assistant, beside the page, with the question asked', async ({ page }) => {
  await setUpAssistant(page);
  await page.goto('/#/overview');
  const palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('what is my net worth');
  await palette.getByRole('option', { name: /Ask the assistant: “what is my net worth”/ }).click();
  await expect(page).toHaveURL(/#\/overview$/);
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel.locator('.assistant-message.user p').last()).toHaveText('what is my net worth');
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at: Net worth/i, {
    timeout: 15_000,
  });
});

test('with no AI provider ready, search offers to set the assistant up rather than an answer', async ({ page }) => {
  await page.route('**/api/assistant/providers', route => route.fulfill({ json: { active: null, providers: [] } }));
  await page.goto('/#/overview');
  const palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('what is my net worth');
  await expect(
    palette.getByRole('option', { name: /Set up the assistant to ask: “what is my net worth”/ }),
  ).toBeVisible();
  await expect(palette.getByRole('option', { name: /^Ask the assistant/ })).toHaveCount(0);
});

test('a category typed in search opens Cash flow filtered to it', async ({ page }) => {
  await page.goto('/#/overview');
  const palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('groceries');
  await palette.getByRole('option', { name: /^Groceries/ }).click();
  await expect(page).toHaveURL(/#\/cash-flow/);
  await expect(page.locator('.filter-chips .chip')).toContainText('Groceries');
});

test('a payee typed in search finds its recurring bill and opens its details', async ({ page }) => {
  await page.goto('/#/overview');
  const palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('mortgage');
  const bill = palette.getByRole('option', { name: /^Mortgage/ });
  // Read out as two parts, never "MortgageOpens…".
  await expect(bill).toHaveAccessibleName(/^Mortgage \S/);
  await bill.click();
  await expect(page.getByRole('dialog', { name: /Mortgage/ })).toBeVisible();
});

// Closing search gives the focus back to what opened it, as any dialog does; a chosen result keeps its own focus.
for (const width of [390, 1280]) {
  test(`closing search gives the focus back to what opened it, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/#/overview');
    const opener = page
      .getByRole('button', { name: /^Search/ })
      .filter({ visible: true })
      .first();
    await opener.click();
    const search = page.getByRole('dialog', { name: /search/i });
    await expect(search).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);
    await expect(opener).toBeFocused();
    // Opened by its key: the focus goes back to where it was.
    await opener.focus();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(search).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}

// A tablet has the tab bar and no sidebar: search and hiding amounts are buttons in its top bar, not only keys.
for (const width of [601, 768, 860]) {
  test(`search and hiding amounts are one tap on a tablet, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/#/overview');
    const bar = page.locator('.topbar-actions');
    await bar.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /search/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await bar.getByRole('button', { name: 'Hide amounts', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Show amounts', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await bar.getByRole('button', { name: 'Show amounts', exact: true }).click();
    expect(await fitsWidth(page)).toBe(true);
  });
}

test('search finds budgets, a report and a page by the words people use, with no list of keywords shown', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  const search = async (words: string) => {
    await page
      .getByRole('button', { name: /^Search/ })
      .filter({ visible: true })
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: 'Search and commands', exact: true });
    await dialog.getByLabel('Search pages, accounts and settings').fill(words);
    return dialog;
  };
  let dialog = await search('budget');
  // The first result is Budgets itself; a setting found by what it does shows its name, not its keywords.
  await expect(dialog.getByRole('option').first()).toContainText('Budgets');
  await expect(dialog).not.toContainText('ntfy');
  await dialog.getByRole('option').first().click();
  await expect(page).toHaveURL(/#\/cash-flow\?section=budgets$/);
  await expect(page.getByRole('heading', { name: 'Budgets' }).first()).toBeVisible();

  dialog = await search('net worth by');
  await dialog.getByRole('option', { name: /Net worth by month/ }).click();
  await expect(page).toHaveURL(/#\/cash-flow\/reports\?view=months$/);
  await expect(page.getByRole('heading', { name: /Net worth by month/ }).first()).toBeVisible();

  dialog = await search('holdings');
  await expect(dialog.getByRole('option', { name: /^Investments/ })).toBeVisible();
});

test('with the assistant turned off on this device, search doesn’t offer to ask it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('olvos-assistant-button', 'off'));
  await page.goto('/#/overview');
  const palette = await openSearch(page);
  await palette.getByLabel('Search pages, accounts and settings').fill('what is my net worth');
  await expect(palette.getByRole('option', { name: /Search transactions for/ })).toBeVisible();
  await expect(palette.getByRole('option', { name: /assistant.*“what is my net worth”/ })).toHaveCount(0);
});
