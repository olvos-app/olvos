// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Helpers that reach a control the way a person would on this screen: its own button, or the menu a phone folds it into.
import { expect, type Locator, type Page } from '@playwright/test';

/** Waits until a closed dialog has taken its step out of the history (src/lib/dialogsteps.ts). A reload before then
 *  would be cancelled by that step back, which no person is quick enough to meet. */
export async function dialogStepsGone(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (window.history.state as { dialogs?: number } | null)?.dialogs ?? 0))
    .toBe(0);
}

/** Says that a dialog doesn't slide sideways. Not asked of WebKit on Linux: it keeps the heading's old width when a
 *  scrollbar appears beside it, which Safari on a Mac doesn't. */
export async function expectNoSideScroll(dialog: Locator) {
  const browser = dialog.page().context().browser()?.browserType().name();
  if (browser === 'webkit' && process.platform === 'linux') return;
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
}

export async function chooseView(page: Page, name: string, scope: Page | Locator = page, label = 'Page view') {
  await scope.getByRole('combobox', { name: label, exact: true }).first().click();
  await page.getByRole('option', { name, exact: true }).click();
}

/** Overview's view: buttons on a wide screen, a list on a narrow one. The default is the short summary, so tests that
 * look at other widgets choose a view that has them. */
export async function overviewView(page: Page, name: string) {
  const combo = page.getByRole('combobox', { name: 'Overview view', exact: true });
  const group = page.getByRole('group', { name: 'Overview view', exact: true });
  await combo.or(group).first().waitFor();
  if (await combo.count()) {
    await combo.click();
    await page.getByRole('option', { name, exact: true }).click();
  } else {
    await group.getByRole('button', { name, exact: true }).click();
  }
}

/** Cash flow's Find, Reports or Import: a button of its own on a wide screen, inside More actions on a phone. */
export async function cashFlowAction(page: Page, name: 'Reports' | 'Import' | 'Find a transaction') {
  const more = page.getByRole('button', { name: 'More actions', exact: true });
  const button = page.getByRole('button', { name, exact: true }).first();
  await more.or(button).first().waitFor();
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  } else {
    await button.click();
  }
}

/** Hide or show amounts: a button in the sidebar on a wide screen, in the top bar on a phone. */
export async function amounts(page: Page, action: 'Hide' | 'Show') {
  await page
    .getByRole('button', { name: `${action} amounts`, exact: true })
    .filter({ visible: true })
    .first()
    .click();
}

/** A chart's View menu: open it (inside `scope`) and pick a style by name. */
export async function chartStyle(scope: Locator, name: string) {
  await scope.locator('.chart-view').first().click();
  await scope.page().getByRole('menuitemradio', { name, exact: true }).click();
}

/** The styles a chart's View menu offers (the menu is closed again afterwards). */
export async function chartStyles(scope: Locator) {
  await scope.locator('.chart-view').first().click();
  const items = scope.page().getByRole('menuitemradio');
  await items.first().waitFor();
  const names = (await items.allTextContents()).map(text => text.trim());
  await scope.page().keyboard.press('Escape');
  await items.first().waitFor({ state: 'detached' });
  return names;
}

/** An account's Edit or Update value on Accounts & assets: buttons on a wide screen, the row's menu on a phone. */
export async function accountAction(page: Page, name: string | RegExp, action: 'Edit' | 'Update value') {
  const words = typeof name === 'string' ? name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : name.source.replace(/^\^/, '');
  const button = page
    .getByRole('button', { name: new RegExp(`^${action === 'Edit' ? 'Edit' : 'Update value of'} ${words}`) })
    .first();
  const menu = page.getByRole('button', { name: new RegExp(`^Actions for ${words}`) }).first();
  // Both are on the page; only one of them shows at a time.
  await button.or(menu).filter({ visible: true }).first().waitFor();
  if (await button.isVisible()) return button.click();
  await menu.click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

/** A price chart's tools: one row on a wide screen; on a phone folded into Chart tools, which this opens (as a dialog
 * on the page's top layer, so look for what is inside it on the page). */
export async function chartTools(scope: Locator) {
  const kit = scope.getByRole('button', { name: /^Chart tools/ });
  const row = scope.getByRole('button', { name: /^Indicators/ });
  await kit.or(row).filter({ visible: true }).first().waitFor();
  if ((await kit.isVisible()) && (await kit.getAttribute('aria-expanded')) !== 'true') await kit.click();
}

/** Closes a phone's Chart tools again, if they are open. */
export async function closeChartTools(scope: Locator) {
  const kit = scope.getByRole('button', { name: /^Chart tools/ });
  if (!(await kit.isVisible())) return;
  if ((await kit.getAttribute('aria-expanded')) === 'true') await scope.page().keyboard.press('Escape');
  // A choice closes them by itself, so they may still be on their way out. Once gone they hand the focus back to their
  // button in a turn of its own: what a test focuses next must come after that.
  await scope.page().getByRole('dialog', { name: 'Chart tools' }).waitFor({ state: 'detached' });
  await scope.page().evaluate(() => new Promise(done => setTimeout(done, 0)));
}

/** A price chart's indicators: inside the phone's Chart tools, or behind their own button on a wide screen. */
export async function chartIndicators(scope: Locator) {
  await chartTools(scope);
  const row = scope.getByRole('button', { name: /^Indicators/ });
  if (await row.isVisible()) await row.click();
}

/** Removes a source with its accounts, naming the ones it has now, as the page does; `check: false` to tidy up after. */
export async function removeSource(page: Page, connectionId: string, { check = true } = {}) {
  const { accounts } = await (await page.request.get('/api/workspace')).json();
  const linked = (accounts as { id: string; source?: { connectionId: string } }[])
    .filter(a => a.source?.connectionId === connectionId)
    .map(a => a.id);
  const response = await page.request.post('/api/sources/remove', {
    data: { connectionId, deleteAccounts: true, accounts: linked },
  });
  if (check) expect(response.ok(), await response.text()).toBeTruthy();
}

/** The More tab on a phone, whose name says how many wait for a look. */
export const moreTab = (page: Page) => page.locator('.mobile-nav').getByRole('button', { name: /^More pages/ });

/**
 * Opens the assistant, the inbox or the alerts the way a person would on this screen: their own button where the bar
 * shows it, or the row in More on a phone, where the top bar keeps only hiding amounts and search.
 */
export async function openFromBar(page: Page, what: 'assistant' | 'inbox' | 'alerts') {
  const names = {
    assistant: { button: /^Ask the assistant$/, row: 'Assistant' },
    inbox: { button: /^Inbox( \(\d+ needs? you\))?$/, row: 'Inbox' },
    alerts: { button: /^Alerts( \(\d+\))?$/, row: 'Alerts' },
  }[what];
  const own = page.getByRole('button', { name: names.button }).filter({ visible: true });
  // Whichever the screen shows, once the shell has drawn it.
  await expect(own.or(moreTab(page)).first()).toBeVisible();
  if (await own.count()) return own.first().click();
  await moreTab(page).click();
  await page
    .getByRole('dialog', { name: 'More', exact: true })
    .getByRole('group', { name: 'Waiting for a look' })
    .getByRole('button', { name: new RegExp(`^${names.row}`) })
    .click();
  // The pointer is left over the dim backdrop where More was. WebKit with a mouse then sends the first press on a
  // control in the new sheet to the sheet itself unless the pointer passed over the sheet first; a finger has no such resting place.
  const opened = page.getByRole('dialog', { name: what === 'assistant' ? 'Assistant' : names.row });
  await opened.locator('h2').first().hover();
}

/** One choice in a labelled group: its button on a wide screen, the labelled chooser on a phone (from four choices),
 *  or a chart range's More list on a phone when it isn't one of the shortcuts. */
export async function choose(scope: Page | Locator, label: string, name: string | RegExp) {
  const page = 'page' in scope ? scope.page() : scope;
  const group = scope.getByRole('group', { name: label, exact: true }).first();
  const combo = scope
    .getByRole('combobox', { name: label, exact: true })
    .or(scope.getByRole('combobox', { name: `More choices: ${label}`, exact: true }))
    .first();
  await group.or(combo).filter({ visible: true }).first().waitFor();
  const button = group.getByRole('button', { name, exact: true });
  if ((await group.isVisible()) && (await button.isVisible())) return button.click();
  await combo.click();
  await page.getByRole('option', { name, exact: true }).click();
}

/** The chosen name in a labelled group, whichever way it is drawn (see `choose`). */
export async function chosen(scope: Page | Locator, label: string) {
  const group = scope.getByRole('group', { name: label, exact: true }).first();
  const combo = scope.getByRole('combobox', { name: label, exact: true }).first();
  await group.or(combo).filter({ visible: true }).first().waitFor();
  if (await combo.isVisible()) return (await combo.innerText()).trim();
  const more = scope.getByRole('combobox', { name: `More choices: ${label}`, exact: true }).first();
  const pressed = group.locator('button[aria-pressed="true"]').filter({ visible: true });
  if (await pressed.count()) return (await pressed.first().innerText()).trim();
  return (await more.innerText()).trim();
}

/** A chart range by name: its button, or on a phone the More list when it isn't one of the three shortcuts. */
export async function pickRange(scope: Page | Locator, name: string) {
  const page = 'page' in scope ? scope.page() : scope;
  const button = scope.getByRole('button', { name, exact: true }).filter({ visible: true });
  const more = scope.getByRole('combobox', { name: /^More choices: / }).first();
  await button.or(more).first().waitFor();
  if (await button.count()) return button.first().click();
  await more.click();
  await page.getByRole('option', { name, exact: true }).click();
}

/** A page's own action (src/components/ui/PageActions.tsx): a button, or on a phone in its More actions menu. */
export async function pageAction(page: Page, name: string) {
  const button = page.locator('.page-actions').getByRole('button', { name, exact: true });
  const more = page.locator('.page-actions').getByRole('button', { name: 'More actions', exact: true });
  await button.or(more).first().waitFor();
  if (await button.isVisible()) return button.click();
  await more.click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** The month plan's schedule, where a buy is recorded or changed: closed under the progress list until asked for. */
export async function openSchedule(page: Page) {
  const schedule = page.locator('.plan-schedule');
  await expect(schedule).toBeVisible();
  if (!(await schedule.evaluate(e => (e as HTMLDetailsElement).open))) await schedule.locator('summary').click();
}

/** Opens money in, out and kept from Overview's panel, and gives the tiles in the sheet. */
export async function openFlow(page: Page) {
  await page.locator('button.kept-line').click();
  const sheet = page.getByRole('dialog', { name: /^In and out/ });
  await expect(sheet).toBeVisible();
  return sheet.getByRole('list', { name: 'Money in and out this period' });
}

/** Shows only these Overview widgets, one under the other, as a layout saved on this device. */
export async function showWidgets(page: Page, ids: string[]) {
  await page.goto('/#/overview');
  await page.evaluate(
    layout => localStorage.setItem('olvos-overview-layout-v4', JSON.stringify(layout)),
    ids.map((i, n) => ({ i, x: 0, y: n * 12, w: 12, h: 12 })),
  );
  await page.reload();
}

/** Opens a holding's own page from Investments' list, by its symbol. */
export async function openHolding(page: Page, symbol: string) {
  await page.goto('/#/investments');
  await page
    .getByRole('button', { name: new RegExp(`^${symbol}\\b`) })
    .first()
    .click();
  await expect(page).toHaveURL(/#\/investments\/holding\?key=/);
}

/** Back from a page whose dialog has just closed: its step in the history goes a moment later, and takes no press. */
export async function backFromPage(page: Page) {
  const steps = () => page.evaluate(() => (history.state as { dialogs?: number } | null)?.dialogs ?? 0);
  await expect.poll(steps).toBe(0);
  await page.goBack();
}

/** Opens the search of pages, accounts and commands from the page's own button. */
export async function openSearch(page: Page) {
  await page
    .getByRole('button', { name: /Search/ })
    .first()
    .click();
  const search = page.getByRole('dialog', { name: 'Search and commands', exact: true });
  await expect(search).toBeVisible();
  return search;
}

/** Planning's typed numbers go back to the ones read from the accounts. */
export async function clearTyped(page: Page) {
  await page.getByRole('button', { name: 'Back to my numbers', exact: true }).click();
  await page.getByRole('button', { name: 'Clear what I typed', exact: true }).click();
}

/** On a narrow screen a Planning calculator folds its inputs under its first answers: opens them, as a person would. On a
 *  wide screen the form is already open and this does nothing. */
export async function openInputs(page: Page) {
  await page.locator('main').locator('.plan-tool, .card:has(input)').first().waitFor();
  const folded = page.locator('details.plan-inputs:not([open]) > summary');
  if (await folded.count()) await folded.first().click();
}
