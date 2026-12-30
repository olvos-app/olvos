// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The assistant beside every page: a navigation bar button (or Shift A) opens the panel without leaving the page.
// The test server's model is synthetic.
import type { Page } from '@playwright/test';

import { expect, test } from './clock';
import { moreTab, openFromBar } from './controls';
import { setUpAssistant } from './setup';

/** The question goes as a person sends it: Enter with a keyboard, the Ask button with a phone's own keyboard. */
async function send(page: Page) {
  const phone = await page.evaluate(
    () => matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches,
  );
  if (phone) {
    await page.getByRole('dialog', { name: 'Assistant' }).getByRole('button', { name: 'Ask', exact: true }).click();
  } else {
    await page.keyboard.press('Enter');
  }
}

test.beforeEach(async ({ page }) => {
  await setUpAssistant(page);
});

test('ask beside the page, keep the page in sight, and come back to earlier conversations', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/#/investments');
  const fab = page.getByRole('button', { name: 'Ask the assistant', exact: true }).filter({ visible: true });
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/#\/investments$/);
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await expect(box).toBeFocused();
  await box.fill('What is my net worth?');
  await send(page);
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at: Net worth/i, {
    timeout: 15_000,
  });
  if ((page.viewportSize()?.width ?? 0) >= 1240) {
    const content = await page.locator('main.content > *').first().boundingBox();
    const side = await panel.boundingBox();
    expect((content?.x ?? 0) + (content?.width ?? 0)).toBeLessThanOrEqual((side?.x ?? 0) + 1);
  }
  if ((page.viewportSize()?.width ?? 0) > 860) {
    // The button sits in the sidebar beside search, so it never covers a figure on the page.
    await box.press('Escape');
    await expect(
      page.locator('.sidebar').getByRole('button', { name: 'Ask the assistant', exact: true }),
    ).toBeVisible();
    const opener = await fab.boundingBox();
    const content = await page.locator('main.content').boundingBox();
    expect((opener?.x ?? 0) + (opener?.width ?? 0)).toBeLessThanOrEqual(content?.x ?? 0);
    await fab.click();
  }
  await box.press('Escape');
  await expect(panel).toHaveCount(0);
  // On a phone it was opened from More, where focus goes back to.
  await expect((page.viewportSize()?.width ?? 0) <= 600 ? moreTab(page) : fab).toBeFocused();
  await page.keyboard.press('Shift+A');
  await expect(panel.locator('.assistant-message.user p')).toHaveText('What is my net worth?');
  await panel.getByRole('button', { name: 'Conversations', exact: true }).click();
  const list = panel.getByRole('region', { name: 'Conversations', exact: true });
  await expect(panel.getByRole('heading', { name: 'Conversations' })).toBeVisible();
  await list
    .getByRole('button', { name: /What is my net worth\?/ })
    .first()
    .click();
  await expect(list).toHaveCount(0);
  await expect(panel.locator('.assistant-message.user p')).toHaveText('What is my net worth?');
  if ((page.viewportSize()?.width ?? 0) > 860) {
    const narrow = (await panel.boundingBox())?.width ?? 0;
    await panel.getByRole('button', { name: 'Make the panel wider' }).click();
    expect((await panel.boundingBox())?.width ?? 0).toBeGreaterThan(narrow + 100);
    await panel.getByRole('button', { name: 'Make the panel narrower' }).click();
  }
  await expect(page.getByRole('link', { name: 'Assistant', exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'New conversation' }).click();
  await expect(panel.locator('.assistant-message')).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'What would you like to know?' })).toBeVisible();
});

test('asking from Signal says how to set it up until the server has a bridge, with no switch before then', async ({
  page,
}) => {
  await page.goto('/#/settings/assistant');
  await expect(page.getByText('Ask from Signal', { exact: true })).toBeVisible();
  await expect(page.getByText(/Set up a Signal bridge on the server first/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Setup guide/ }).last()).toHaveAttribute(
    'href',
    /self-hosting\.md#asking-from-signal-optional$/,
  );
  await expect(page.getByRole('switch', { name: 'Ask from Signal' })).toHaveCount(0);
});

test('a tablet held upright, with no sidebar, opens the assistant from the top bar', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/#/overview');
  await expect(page.locator('.sidebar')).toBeHidden();
  const opener = page.locator('.topbar').getByRole('button', { name: 'Ask the assistant', exact: true });
  await opener.click();
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
});

test('the button can be switched off on this device', async ({ page }) => {
  // Where the button shows in a bar (on a phone it is a row in More, checked in phoneshell.spec.ts).
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/settings/assistant');
  await expect(page.getByRole('button', { name: 'Ask the assistant', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Show the assistant' }).click();
  await expect(page.getByRole('button', { name: 'Ask the assistant', exact: true })).toHaveCount(0);
  await page.keyboard.press('Shift+A');
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Ask the assistant', exact: true })).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show the assistant' }).click();
  await expect(page.getByRole('button', { name: 'Ask the assistant', exact: true })).toBeVisible();
});

test('the panel knows what is on screen: it suggests questions about it and sends its name with the question', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/#/markets/SMPL');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await panel.getByRole('button', { name: 'New conversation' }).click();
  await expect(panel.getByText('About: Markets, SMPL')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Do I hold SMPL, and how much?' })).toBeVisible();
  await panel.getByRole('button', { name: 'Do I hold SMPL, and how much?' }).click();
  await expect(panel.locator('.assistant-message.user').last()).toContainText('Asked about Markets, SMPL');
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at: Net worth/i, {
    timeout: 15_000,
  });
  const threads = await (await page.request.post('/api/assistant/threads', { data: {} })).json();
  const thread = await (await page.request.post('/api/assistant/thread', { data: { id: threads[0].id } })).json();
  expect(thread.messages[0].context).toBe('Markets, SMPL');
  await panel.getByRole('button', { name: 'Ask without “Markets, SMPL”' }).click();
  await expect(panel.getByText('About: Markets, SMPL')).toHaveCount(0);
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('And in general?');
  await send(page);
  await expect(panel.locator('.assistant-message.user p').last()).toHaveText('And in general?');
  await page.goto('/#/planning/retirement');
  // On a phone the panel is a sheet over the page: going to another page closes it, as Back does. Opened again there,
  // it is about that page.
  if (!(await panel.isVisible())) await openFromBar(page, 'assistant');
  await expect(panel.getByText('About: Planning, Retirement')).toBeVisible();
  // Pages about Olvos itself have no subject to ask about.
  await page.goto('/#/settings');
  await expect(panel.locator('.assistant-context')).toHaveCount(0);
});

test('ask about a card: the panel explains it, with the card as what the question is about', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/#/markets');
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Markets today', exact: true }) });
  await card.hover();
  await card.getByRole('button', { name: 'Ask the assistant about Markets today' }).click();
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const question = panel.locator('.assistant-message.user').last();
  await expect(question.locator('p')).toHaveText('Explain “Markets today” for me: what it shows and what stands out.');
  await expect(question).toContainText('Asked about Markets, Markets today');
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at: Net worth/i, {
    timeout: 15_000,
  });
  await page.goto('/#/settings');
  await expect(page.locator('.card-ask')).toHaveCount(0);
});

test('selected text on a page is asked about with one button, and only when pressed', async ({ page }) => {
  await page.goto('/#/overview');
  const heading = page.getByRole('heading', { name: 'Overview', level: 1 });
  await expect(heading).toBeVisible();
  const ask = page.getByRole('button', { name: 'Ask about this', exact: true });
  await expect(ask).toHaveCount(0);
  // Select the heading as a person would by dragging over it.
  await heading.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect(ask).toBeVisible();
  await ask.click();
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel.locator('.assistant-message.user p').last()).toHaveText('What does this mean: “Overview”?');
  await expect(ask).toHaveCount(0);
});

test('text selected before the page knows a provider is set up gets the button too', async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>(resolve => (answer = resolve));
  await page.route('**/api/assistant/providers*', async route => {
    await held;
    await route.continue();
  });
  await page.goto('/#/overview');
  const heading = page.getByRole('heading', { name: 'Overview', level: 1 });
  await heading.evaluate(el => window.getSelection()!.selectAllChildren(el));
  const ask = page.getByRole('button', { name: 'Ask about this', exact: true });
  await page.waitForTimeout(400); // past the pause the button waits after a selection
  await expect(ask).toHaveCount(0);
  answer();
  await expect(ask).toBeVisible();
});

test('the panel’s width is dragged at its edge or set with the arrow keys, and kept', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) <= 860, 'a phone shows the panel full screen');
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const edge = panel.getByRole('separator', { name: /Panel width/ });
  await expect(edge).toHaveAttribute('aria-valuenow', '440');
  // The conversation takes the focus when it opens.
  await expect(panel.getByRole('textbox', { name: 'Your question', exact: true })).toBeFocused();
  await edge.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await expect(edge).toHaveAttribute('aria-valuenow', '560');
  expect(Math.round((await panel.boundingBox())!.width)).toBe(560);
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x - 96, box.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect(edge).toHaveAttribute('aria-valuenow', '660');
  const content = (await page.locator('main.content > *').first().boundingBox())!;
  expect(content.x + content.width).toBeLessThanOrEqual((await panel.boundingBox())!.x + 1);
  await page.reload();
  await openFromBar(page, 'assistant');
  await expect(
    page.getByRole('dialog', { name: 'Assistant' }).getByRole('separator', { name: /Panel width/ }),
  ).toHaveAttribute('aria-valuenow', '660');
});

test('with the panel docked, the Overview chart keeps its range and its styles apart', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1240, 'the panel docks beside the page only on wide screens');
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
  const range = (await page.locator('.hero-range').boundingBox())!;
  const styles = page.locator('.hero .chart-style button');
  await expect(styles.first()).toBeVisible();
  for (let i = 0; i < (await styles.count()); i++) {
    const b = (await styles.nth(i).boundingBox())!;
    const apart =
      b.x >= range.x + range.width ||
      b.x + b.width <= range.x ||
      b.y >= range.y + range.height ||
      b.y + b.height <= range.y;
    expect(apart).toBe(true);
  }
});

test('with the panel docked, transactions read as cards and keep their amounts in sight', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1240, 'the panel docks beside the page only on wide screens');
  await page.goto('/#/cash-flow');
  const table = page.locator('table.transactions-table');
  await expect(table.locator('tbody tr').first()).toBeVisible();
  await openFromBar(page, 'assistant');
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
  await expect
    .poll(() => table.evaluate(t => (t.parentElement ? t.parentElement.scrollWidth - t.parentElement.clientWidth : 1)))
    .toBeLessThanOrEqual(0);
  const amount = await table.locator('tbody tr').first().locator('td.amount').boundingBox();
  const wrap = await table.locator('..').boundingBox();
  expect((amount?.x ?? 0) + (amount?.width ?? 0)).toBeLessThanOrEqual((wrap?.x ?? 0) + (wrap?.width ?? 0) + 1);
});

test('with the panel docked, a setting’s control goes under its words instead of squeezing them', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1240, 'the panel docks beside the page only on wide screens');
  await page.goto('/#/settings/appearance');
  await openFromBar(page, 'assistant');
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
  const row = page.locator('.setting-row').filter({ hasText: 'The tones around the ink' });
  await expect(row).toBeVisible();
  await expect.poll(() => row.evaluate(r => r.scrollWidth - r.clientWidth)).toBeLessThanOrEqual(0);
  expect((await row.locator('> div').first().boundingBox())?.width ?? 0).toBeGreaterThan(160);
});

test('on a phone the panel is a real modal: the page behind is out of reach until it closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  // Phones open it from More.
  const opener = moreTab(page);
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel).toHaveAttribute('aria-modal', 'true');
  await expect(panel.getByRole('textbox', { name: 'Your question', exact: true })).toBeFocused();
  // The page behind is inert: not focusable, not in the reading order.
  expect(await page.locator('#main-content').evaluate(el => el.closest('[inert]') !== null)).toBe(true);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(
      await panel.evaluate(el => el.contains(document.activeElement) || document.activeElement === document.body),
    ).toBe(true);
  }
  // It fills a phone's screen; closing it gives the page back.
  await panel.getByRole('button', { name: 'Close the assistant', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(await page.locator('#main-content').evaluate(el => el.closest('[inert]') === null)).toBe(true);
  await expect(opener).toBeFocused();
});

test('a screen reader hears what the assistant is doing and when the answer is in, not every streamed word', async ({
  page,
}) => {
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  // The conversation is a log that isn't read out as it changes.
  await expect(panel.getByRole('log', { name: 'Conversation' })).toHaveAttribute('aria-live', 'off');
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('What is my net worth?');
  await send(page);
  const said = panel.locator('p.sr-only[role="status"]');
  await expect(said).toHaveText('Answer ready', { timeout: 30_000 });
});

test('a suggestion leaves what is typed in the box; Escape stops an answer before it closes the panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await box.fill('Half a thought');
  await panel.locator('.assistant-example').first().click();
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at/i, { timeout: 15_000 });
  await expect(box).toHaveValue('Half a thought');
  // A slow answer: Escape pressed on the panel's own buttons stops it, and the panel stays open.
  await box.fill('Tell me slowly about my spending');
  await send(page);
  await expect(panel.locator('.assistant-message.writing')).toContainText('word2');
  await panel.getByRole('button', { name: 'New conversation', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText('Stopped');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('reading further up keeps its place while an answer is written; More below goes to the end', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await box.fill('What is my net worth?');
  await send(page);
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at/i, { timeout: 15_000 });
  await box.fill('Tell me slowly about my spending');
  await send(page);
  await expect(panel.locator('.assistant-message.writing')).toContainText('word3');
  const log = panel.getByRole('log', { name: 'Conversation' });
  await log.evaluate(el => el.scrollTo({ top: 0 }));
  await expect(panel.getByRole('button', { name: 'More below', exact: true })).toBeVisible();
  // Still where it was while more words arrive.
  await expect(panel.locator('.assistant-message.writing')).toContainText('word8');
  expect(await log.evaluate(el => el.scrollTop)).toBeLessThan(20);
  await panel.getByRole('button', { name: 'More below', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'More below', exact: true })).toHaveCount(0);
  await expect.poll(() => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(60);
  await panel.getByRole('button', { name: 'Stop', exact: true }).click();
});

test('what is typed in the question box is still there after closing the panel or looking at the conversations', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  const open = page.getByRole('button', { name: 'Ask the assistant', exact: true });
  await open.click();
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('How much did I spend on');
  await panel.getByRole('button', { name: 'Close the assistant', exact: true }).click();
  await open.click();
  await expect(panel.getByRole('textbox', { name: 'Your question', exact: true })).toHaveValue(
    'How much did I spend on',
  );
  await panel.getByRole('button', { name: 'Conversations', exact: true }).click();
  await panel.getByRole('button', { name: 'Conversations', exact: true }).click();
  await expect(panel.getByRole('textbox', { name: 'Your question', exact: true })).toHaveValue(
    'How much did I spend on',
  );
});

test('the page a question is about, with the period on screen, can be taken off and put back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await panel.getByRole('button', { name: /^Ask without “Overview, \w+ \d{4}”$/ }).click();
  await expect(panel.getByText(/^About: Overview, \w+ \d{4}$/)).toHaveCount(0);
  await panel.getByRole('button', { name: /^Ask about Overview, \w+ \d{4}$/ }).click();
  await expect(panel.getByText(/^About: Overview, \w+ \d{4}$/)).toBeVisible();
});

test('a search typed on the page goes with the question, and only while it is there', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/cash-flow');
  const search = page.getByRole('textbox', { name: 'Search transactions' });
  await search.fill('Groceries');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await expect(panel.getByText(/^About: Cash flow, \w+ \d{4}, search “Groceries”$/)).toBeVisible();
  // Cleared beside the open panel, it goes from the question too.
  await search.fill('');
  await expect(panel.getByText(/^About: Cash flow, \w+ \d{4}$/)).toBeVisible();
  await search.fill('Rent');
  await expect(panel.getByText(/search “Rent”/)).toBeVisible();
  // Another page doesn't carry it.
  await page.goto('/#/overview');
  await expect(panel.getByText(/^About: Overview, \w+ \d{4}$/)).toBeVisible();
  await expect(panel.getByText(/search “/)).toHaveCount(0);
});

test('the first questions offered fit what there is: goals are asked about only once one is set', async ({ page }) => {
  test.setTimeout(45_000);
  const open = async () => {
    await page.goto('/#/planning');
    await page.reload();
    await openFromBar(page, 'assistant');
    return page.getByRole('dialog', { name: 'Assistant' }).locator('.assistant-example');
  };
  const goalsQuestion = 'How are my goals doing?';
  const without = await open();
  await expect(without.first()).toBeVisible();
  await expect(without.filter({ hasText: goalsQuestion })).toHaveCount(0);
  const saved = await page.request.post('/api/goals/save', {
    data: {
      name: 'Suggested fund',
      target: '5000.00',
      currency: 'EUR',
      date: '2030-01-01',
      accountIds: [],
      saved: '0',
    },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const examples = await open();
  await expect(examples.first()).toHaveText(goalsQuestion);
  expect(await examples.count()).toBeLessThanOrEqual(3);
});

test('a provider that cannot be reached is said as that, with Try again and the settings; the question is kept', async ({
  page,
}) => {
  test.setTimeout(45_000);
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await box.fill('Is my model out of reach today?');
  await send(page);
  const alert = panel.getByRole('alert');
  await expect(alert).toContainText('The provider can’t be reached. Check that it’s running and its address is right.');
  await expect(alert).not.toContainText(/Something went wrong|Reference/);
  await expect(alert.getByRole('button', { name: 'AI assistant settings' })).toBeVisible();
  // Nothing was sent: the question is back in the box, and no half conversation is left.
  await expect(box).toHaveValue('Is my model out of reach today?');
  await expect(panel.locator('.assistant-message.user')).toHaveCount(0);
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at/i, { timeout: 15_000 });
  await expect(panel.locator('.assistant-message.user p')).toHaveText('Is my model out of reach today?');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(box).toHaveValue('');
});

test('on a phone, Return starts a new line in the question and the Ask button sends it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'A phone’s own keyboard; with a keyboard and pointer, Enter sends');
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await box.fill('What did I spend');
  await box.press('Enter');
  await box.pressSequentially('this month?');
  await expect(box).toHaveValue('What did I spend\nthis month?');
  await expect(panel.locator('.assistant-message.user')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(panel.locator('.assistant-message.user')).toHaveCount(1);
  await expect(box).toHaveValue('');
});

test('with amounts hidden the conversation is covered until asked for, titles too, and covered again when hidden again', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('Can I afford €1,500 rent?');
  await send(page);
  const log = panel.getByRole('log', { name: 'Conversation' });
  await expect(log.locator('.assistant-message.assistant').last()).toContainText(/looked at/i, { timeout: 15_000 });

  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'H', shiftKey: true })));
  await expect(log.locator('.assistant-message')).toHaveCount(0);
  await expect(log).toContainText('Amounts are hidden, so this conversation is too.');
  await expect(log).not.toContainText('1,500');

  // A new answer while covered stays covered.
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('And next month?');
  await send(page);
  await expect(panel.getByRole('status')).toHaveText('Answer ready', { timeout: 15_000 });
  await expect(log.locator('.assistant-message')).toHaveCount(0);

  // The list of conversations hides the figures in their titles, in what is read out too.
  await panel.getByRole('button', { name: 'Conversations', exact: true }).click();
  const list = panel.getByRole('region', { name: 'Conversations', exact: true });
  await expect(list).toContainText('Can I afford €••••• rent?');
  await expect(list.getByRole('button', { name: /1,500/ })).toHaveCount(0);

  // Renaming would show the title as it is: not offered while hidden.
  await expect(list.getByRole('button', { name: /^Rename/ })).toHaveCount(0);
  await list.getByText('Can I afford €••••• rent?').click();

  const reveal = log.getByRole('button', { name: 'Show conversation', exact: true });
  await reveal.click();
  await expect(log.locator('.assistant-message.user p').first()).toHaveText('Can I afford €1,500 rent?');
  // A button that goes when the conversation is covered hands focus to the way back.
  await log.locator('.assistant-copy').first().focus();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'H', shiftKey: true })));
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'H', shiftKey: true })));
  await expect(log.locator('.assistant-message')).toHaveCount(0);
  await expect(reveal).toBeFocused();

  // Shown for one conversation only: a new one is covered again.
  await reveal.click();
  await panel.getByRole('button', { name: 'New conversation', exact: true }).click();
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('Is €900 a month enough?');
  await send(page);
  await expect(panel.getByRole('status')).toHaveText('Answer ready', { timeout: 15_000 });
  await expect(log.locator('.assistant-message')).toHaveCount(0);
  await expect(log).not.toContainText('900');
});

test('a wide answer table reads as one card per row on a narrow panel, each figure under its column', async ({
  page,
}) => {
  test.setTimeout(45_000);
  await page.goto('/#/overview');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  const box = panel.getByRole('textbox', { name: 'Your question', exact: true });
  await box.fill('How did I do month by month?');
  await send(page);
  const table = panel.getByRole('table');
  await expect(table).toBeVisible({ timeout: 15_000 });
  // Still a table to a screen reader, with its column names.
  await expect(table.getByRole('columnheader')).toHaveText(['Month', 'In', 'Out', 'Left']);
  await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText(['January', '3200', '2100', '1100']);
  const wrap = panel.locator('.table-wrap').first();
  const narrow = ((await wrap.boundingBox())?.width ?? 0) <= 420;
  const row = table.locator('tbody tr').first();
  const cells = row.locator('td');
  const first = await cells.nth(0).boundingBox();
  const second = await cells.nth(1).boundingBox();
  if (narrow) {
    // Stacked: the figures sit under the title, each with its column's name, and nothing scrolls sideways.
    expect(second?.y ?? 0).toBeGreaterThan((first?.y ?? 0) + 1);
    expect(await cells.nth(1).evaluate(el => getComputedStyle(el, '::before').content)).toBe('"In"');
    expect(await wrap.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  } else {
    expect(Math.abs((second?.y ?? 0) - (first?.y ?? 0))).toBeLessThan(2);
  }
});

test('a question handed over while the conversation is still opening waits for it, then follows its history', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/#/markets');
  await openFromBar(page, 'assistant');
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await panel.getByRole('textbox', { name: 'Your question', exact: true }).fill('What is my net worth?');
  await send(page);
  await expect(panel.locator('.assistant-message.assistant').last()).toContainText(/looked at/i, { timeout: 15_000 });
  await panel.getByRole('button', { name: 'Close the assistant', exact: true }).click();
  await expect(panel).toHaveCount(0);

  // Opening the conversation again is slow; a card's question comes in meanwhile.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  await page.route('**/api/assistant/thread', async route => {
    await held;
    await route.continue();
  });
  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Markets today', exact: true }) });
  await card.hover();
  await card.getByRole('button', { name: 'Ask the assistant about Markets today' }).click();
  await expect(panel).toBeVisible();
  await page.waitForTimeout(300);
  await expect(panel.locator('.assistant-message.user')).toHaveCount(0);
  release();
  const asked = panel.locator('.assistant-message.user p');
  await expect(asked).toHaveText([
    'What is my net worth?',
    'Explain “Markets today” for me: what it shows and what stands out.',
  ]);
  await expect(panel.locator('.assistant-message.assistant')).toHaveCount(2, { timeout: 15_000 });
});

test('with no AI provider set up, cards carry no Ask sparkle that only leads to setup', async ({ page }) => {
  await page.route('**/api/assistant/providers', async route => {
    const body = await (await route.fetch()).json();
    body.providers = body.providers.map((p: { ready: boolean }) => ({ ...p, ready: false }));
    await route.fulfill({ json: body });
  });
  await page.goto('/#/markets');
  await expect(page.getByRole('heading', { name: 'Markets today', exact: true })).toBeVisible();
  await expect(page.locator('.card-ask')).toHaveCount(0);
});

test('a long model name at the largest text leaves the line saying where a question goes readable', async ({
  page,
}) => {
  const set = (value: string) =>
    page.request.post('/api/preferences', { data: { values: { 'olvos-text-size': value } } });
  const model = (name: string) =>
    page.request.post('/api/assistant/configure', { data: { id: 'ollama', model: name, active: true } });
  expect((await model('example-organisation/a-very-long-model-name-instruct-70b')).ok()).toBeTruthy();
  expect((await set('xlarge')).ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page.reload();
  await openFromBar(page, 'assistant');
  const line = page.getByRole('dialog', { name: 'Assistant' }).locator('.assistant-privacy');
  await expect(line).toContainText('Sent only to Ollama');
  const lines = await line.evaluate(e => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
  expect(lines).toBeLessThan(2.5);
  const foot = page.locator('.assistant-foot');
  expect(await foot.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
});
