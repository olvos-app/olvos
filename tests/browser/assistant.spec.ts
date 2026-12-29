// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The AI assistant: set a provider up in Settings, ask in the panel, read the answer and what it looked at.
// The test server's provider is synthetic (tests/browser/source-browser-server.mjs); nothing is sent anywhere.
import type { Page } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, test } from './clock';
import { fitsWidth, loadWorkspace, setUpAssistant } from './setup';

/** An old link to the assistant's page opens the panel over Overview. */
async function openAssistant(page: Page) {
  await page.goto('/#/assistant');
  await expect(page).toHaveURL(/#\/overview$/);
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toBeVisible();
}

/** A fresh load: the panel's open state lives in the tab, so it opens again. */
async function reloadAssistant(page: Page) {
  await page.reload();
  await openAssistant(page);
}

/** The conversation list, shown in the panel until one is picked. */
async function conversations(page: Page) {
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  if (!(await panel.isVisible())) await openAssistant(page);
  const list = panel.getByRole('region', { name: 'Conversations', exact: true });
  if (!(await list.isVisible())) await panel.getByRole('button', { name: 'Conversations', exact: true }).click();
  await expect(list).toBeVisible();
  return list;
}

test('set up a local model, ask a question, keep the conversation', async ({ page }) => {
  await openAssistant(page);
  await expect(page.getByText(/Add an AI provider first/)).toBeVisible();
  await page.getByRole('button', { name: 'Set up a provider', exact: true }).click();
  await expect(page).toHaveURL(/#\/settings\/assistant$/);
  // The panel steps aside for Settings (on a phone it would cover it).
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toHaveCount(0);
  const ollama = page.locator('.ai-provider', { hasText: 'Ollama (on your machine)' });
  // Each provider is one line until it is opened.
  await expect(ollama.getByRole('textbox', { name: 'Model' })).toHaveCount(0);
  await ollama.getByRole('button', { name: 'Set up', exact: true }).click();
  await ollama.getByRole('textbox', { name: 'Model' }).fill('llama3.2');
  await ollama.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ollama.getByRole('textbox', { name: 'Model' })).toHaveCount(0);
  await ollama.getByRole('button', { name: 'Make default', exact: true }).click();
  await expect(ollama.getByText('Default', { exact: true })).toBeVisible();

  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('What is my net worth?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.assistant-thinking').getByText('Looking at Net worth…', { exact: true })).toBeVisible();
  // Said once for a screen reader too, in the status line rather than the streaming log.
  await expect(page.locator('p.sr-only[role="status"]')).toHaveText('Looking at Net worth…');
  await expect(page.locator('.assistant-message.writing')).toContainText('net worth');
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer.locator('strong', { hasText: 'net worth' })).toBeVisible();
  await expect(answer.getByRole('table').first()).toBeVisible();
  await expect(answer.locator('td.num.right').first()).toHaveText('1');
  await expect(answer.locator('td').first()).not.toHaveClass(/right/);
  await expect(answer.locator('.answer-chart figcaption')).toHaveText('Where it sits');
  await expect(answer.locator('.answer-chart')).toContainText('Travel card');
  await expect(answer).toContainText(/looked at: Net worth/i, { timeout: 15_000 });
  await expect(page.getByText(/Sent only to Ollama \(on your machine\)/)).toBeVisible();
  await reloadAssistant(page);
  await (await conversations(page)).getByRole('button', { name: /^What is my net worth\?/ }).click();
  await expect(page.locator('.assistant-message.assistant')).toHaveCount(1);
  // It can be renamed: Enter keeps the new name, Escape leaves it as it was.
  let list = await conversations(page);
  await list
    .getByRole('button', { name: /^Rename / })
    .first()
    .click();
  await list.getByRole('textbox', { name: 'Conversation name' }).fill('Where my money sits');
  await page.keyboard.press('Enter');
  await expect(list.getByRole('button', { name: /^Where my money sits/ })).toBeVisible();
  await list
    .getByRole('button', { name: /^Rename / })
    .first()
    .click();
  await list.getByRole('textbox', { name: 'Conversation name' }).fill('Not this');
  await page.keyboard.press('Escape');
  await expect(list.getByRole('button', { name: /^Where my money sits/ })).toBeVisible();
  await reloadAssistant(page);
  list = await conversations(page);
  await expect(list.getByRole('button', { name: /^Where my money sits/ })).toBeVisible();
  const threads = list;
  await threads
    .getByRole('button', { name: /^Delete / })
    .first()
    .click();
  await expect(threads.getByRole('button', { name: /^Where my money sits/ })).toHaveCount(0);
  await threads.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(threads.getByRole('button', { name: /^Where my money sits/ })).toBeVisible();
});

test('a suggested rule and goal wait for the person, who applies one and dismisses the other', async ({ page }) => {
  await setUpAssistant(page);
  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('Suggest a rule and a goal');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer).toContainText('Two suggestions are waiting for you.', { timeout: 15_000 });
  const suggestions = answer.getByRole('group', { name: 'Suggested changes' });
  const rule = suggestions
    .locator('.assistant-proposal')
    .filter({ hasText: 'Rule: transactions containing “Supermarket” go to Groceries' });
  const goal = suggestions.locator('.assistant-proposal').filter({ hasText: /Goal: Emergency fund, €6,000/ });
  await expect(rule).toBeVisible();
  await expect(goal).toBeVisible();
  // Suggestions are not reads.
  await expect(answer).not.toContainText(/looked at/i);
  expect(
    (await (await page.request.post('/api/goals', { data: {} })).json()).goals.some(
      (g: { name: string }) => g.name === 'Emergency fund',
    ),
  ).toBe(false);
  // Before it's applied, a rule says what it would match today.
  await expect(rule).toContainText(/Matches (\d+ transactions?|nothing yet)/);
  await rule.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(rule).toContainText('Applied');
  await expect(rule).not.toContainText('Matches');
  await goal.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(goal).toContainText('Dismissed');
  expect(
    (await (await page.request.post('/api/goals', { data: {} })).json()).goals.some(
      (g: { name: string }) => g.name === 'Emergency fund',
    ),
  ).toBe(false);
  const categories = await (await page.request.get('/api/categories')).json();
  expect(JSON.stringify(categories)).toContain('Supermarket');
  await reloadAssistant(page);
  await (await conversations(page)).getByRole('button', { name: /^Suggest a rule and a goal/ }).click();
  await expect(page.locator('.assistant-proposal').filter({ hasText: 'Supermarket' })).toContainText('Applied');
  await expect(page.locator('.assistant-proposal').filter({ hasText: 'Emergency fund' })).toContainText('Dismissed');
  // An applied change links to where it is kept; a dismissed one doesn't.
  await expect(
    page
      .locator('.assistant-proposal')
      .filter({ hasText: 'Emergency fund' })
      .getByRole('button', { name: 'View goal' }),
  ).toHaveCount(0);
  await page
    .locator('.assistant-proposal')
    .filter({ hasText: 'Supermarket' })
    .getByRole('button', { name: 'View rule', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/settings\/categories$/);
  await expect(page.locator('.assistant-proposal')).toHaveCount(0);
  // Applied from the conversation, a goal is saved once, through the same request that records it.
  const asked = await (
    await page.request.post('/api/assistant/ask', { data: { question: 'Suggest a rule and a goal' } })
  ).json();
  const threadId = asked.threadId as string;
  const fresh = (asked.reply.proposals as { id: string; kind: string }[]).find(p => p.kind === 'goal');
  for (let press = 0; press < 2; press++) {
    const decided = await page.request.post('/api/assistant/proposal', {
      data: { threadId, proposalId: fresh?.id, status: 'applied' },
    });
    expect((await decided.json()).proposal.status).toBe('applied');
  }
  const goals = (await (await page.request.post('/api/goals', { data: {} })).json()).goals as {
    id: string;
    name: string;
  }[];
  const made = goals.filter(g => g.name === 'Emergency fund');
  expect(made).toHaveLength(1);
  await page.request.post('/api/goals/remove', { data: { id: made[0].id } });

  // A goal applied in the conversation links to Planning, where it now is.
  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('Suggest a rule and a goal');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const next = page.locator('.assistant-message.assistant').last();
  const nextGoal = next.locator('.assistant-proposal').filter({ hasText: /Goal: Emergency fund/ });
  await nextGoal.getByRole('button', { name: 'Apply', exact: true }).click({ timeout: 15_000 });
  await expect(nextGoal).toContainText('Applied');
  await nextGoal.getByRole('button', { name: 'View goal', exact: true }).click();
  await expect(page).toHaveURL(/#\/planning\/goal$/);
  await expect(page.getByRole('dialog', { name: 'Assistant' })).toHaveCount(0);
  await expect(page.getByText('Emergency fund').first()).toBeVisible();
});

test('two suggestions decided at once each keep their own answer', async ({ page }) => {
  await setUpAssistant(page);
  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('Suggest a rule and a goal');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer).toContainText('Two suggestions are waiting for you.', { timeout: 15_000 });
  const rule = answer.locator('.assistant-proposal').filter({ hasText: 'Supermarket' });
  const goal = answer.locator('.assistant-proposal').filter({ hasText: 'Emergency fund' });
  // The first decision's answer waits until the second's is in.
  let release = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let first = true;
  await page.route('**/api/assistant/proposal', async route => {
    const wait = first;
    first = false;
    if (wait) await held;
    await route.continue();
  });
  await rule.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await goal.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(goal).toContainText('Dismissed');
  await expect(rule.getByRole('button', { name: 'Dismiss', exact: true })).toBeDisabled();
  release();
  await expect(rule).toContainText('Dismissed');
  await expect(goal).toContainText('Dismissed');
});

test('an applied suggestion can be undone: the rule and the goal go, and Apply is offered again', async ({ page }) => {
  await setUpAssistant(page);
  const goalNamed = async () =>
    ((await (await page.request.post('/api/goals', { data: {} })).json()).goals as { name: string }[]).filter(
      g => g.name === 'Emergency fund',
    ).length;
  const saved = async () => (await (await page.request.get('/api/categories')).json()).rules as { text: string }[];
  const rules = async () => JSON.stringify(await saved());
  const rulesBefore = await rules();
  const goalsBefore = await goalNamed();
  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('Suggest a rule and a goal');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = page.locator('.assistant-message.assistant').last();
  const suggestions = answer.getByRole('group', { name: 'Suggested changes' });
  const rule = suggestions.locator('.assistant-proposal').filter({ hasText: 'Supermarket' });
  const goal = suggestions.locator('.assistant-proposal').filter({ hasText: /Goal: Emergency fund/ });
  await rule.getByRole('button', { name: 'Apply', exact: true }).click({ timeout: 15_000 });
  await expect(rule).toContainText('Applied');
  expect(await rules()).not.toBe(rulesBefore);
  await rule.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(suggestions.getByRole('status').last()).toHaveText(/^Taken back, \d+ transactions? moved back$/);
  await expect(rule.getByRole('button', { name: 'Apply', exact: true })).toBeVisible();
  expect(await rules()).toBe(rulesBefore);
  await goal.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(goal).toContainText('Applied');
  expect(await goalNamed()).toBe(goalsBefore + 1);
  await goal.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(suggestions.getByRole('status').last()).toHaveText('Taken back, the goal is removed');
  expect(await goalNamed()).toBe(goalsBefore);
  // Kept that way in the conversation.
  await reloadAssistant(page);
  await (
    await conversations(page)
  )
    .getByRole('button', { name: /^Suggest a rule and a goal/ })
    .first()
    .click();
  const reopened = page.locator('.assistant-proposal').filter({ hasText: 'Supermarket' }).last();
  await expect(reopened.getByRole('button', { name: 'Apply', exact: true })).toBeVisible();
});

test('a suggested goal says which account it will follow, when one clearly fits, and follows it once applied', async ({
  page,
}) => {
  const demo = demoWorkspace();
  const everyday = demo.accounts.find(a => a.id === 'cash')!;
  const workspace = {
    ...demo,
    accounts: [...demo.accounts, { ...everyday, id: 'rainy', name: 'Rainy day', amount: '4000.00' }],
  };
  await loadWorkspace(page, workspace);
  await setUpAssistant(page);
  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('Suggest a rule and a goal');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const goal = page
    .locator('.assistant-message.assistant')
    .last()
    .locator('.assistant-proposal')
    .filter({ hasText: /Goal: Emergency fund/ });
  await expect(goal).toContainText('Follows what’s in Rainy day', { timeout: 15_000 });
  // Taken by another goal meanwhile: Apply asks again rather than link something else, and the card reads it anew.
  const other = await (
    await page.request.post('/api/goals/save', {
      data: { name: 'Elsewhere', target: '100', currency: 'EUR', accountIds: ['rainy'], saved: '0' },
    })
  ).json();
  await goal.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'The account this goal would follow has changed. Check it and apply again.',
  );
  await expect(goal).not.toContainText('Follows');
  await page.request.post('/api/goals/remove', { data: { id: other.id } });
  // Freed again: the next decision reads it once more.
  await page
    .locator('.assistant-proposal')
    .filter({ hasText: 'Supermarket' })
    .last()
    .getByRole('button', { name: 'Dismiss', exact: true })
    .click();
  await expect(goal).toContainText('Follows what’s in Rainy day');
  await goal.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(goal).toContainText('Applied');
  await expect(goal).not.toContainText('Follows');
  const made = (
    (await (await page.request.post('/api/goals', { data: {} })).json()).goals as {
      name: string;
      accountIds: string[];
    }[]
  ).filter(g => g.name === 'Emergency fund');
  expect(made.map(g => g.accountIds)).toEqual([['rainy']]);
  // Undone as made, with its account.
  await goal.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(goal).toContainText('Follows what’s in Rainy day');
  expect(
    ((await (await page.request.post('/api/goals', { data: {} })).json()).goals as { name: string }[]).filter(
      g => g.name === 'Emergency fund',
    ),
  ).toHaveLength(0);
});

test('a headline figure in an answer is drawn as the app’s own figure, formatted by it', async ({ page }) => {
  // Synthesis records what it would say.
  await page.addInitScript(() => {
    const spoken: string[] = [];
    (window as unknown as { __spoken: string[] }).__spoken = spoken;
    (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance = class {
      text: string;
      lang = '';
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    };
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak: (u: { text: string }) => spoken.push(u.text), cancel: () => {} },
    });
  });
  await loadWorkspace(page);
  await setUpAssistant(page);
  await openAssistant(page);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('My net worth in one figure?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer).toContainText(/looked at: Net worth/i, { timeout: 15_000 });
  const figure = answer.locator('.answer-figures .stat');
  await expect(figure).toContainText('Net worth');
  await expect(figure).toContainText('€15,710.50');
  await expect(figure).toContainText(/[−-]€120\.25 since 20 Sep 2026/);
  await expect(figure).toContainText('20 Oct 2026');
  // Not the model's own words for it: no JSON left in the answer.
  await expect(answer).not.toContainText('"label"');
  // Read aloud whole: the amount as shown, its date and its change.
  await answer.getByRole('button', { name: 'Read aloud' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' ')))
    .toMatch(/^Net worth: €15,710\.50\. 20 Oct 2026\. [−-]€120\.25 since 20 Sep 2026\. Your net worth/);
});

test('several models: one chosen per question, and another model answers the same question to compare', async ({
  page,
}) => {
  test.setTimeout(60_000);
  for (const data of [
    { id: 'ollama', model: 'llama3.2', active: true },
    { id: 'custom', base: 'http://10.0.0.5/v1', model: 'second-model' },
  ]) {
    expect((await page.request.post('/api/assistant/configure', { data })).ok()).toBeTruthy();
  }
  await reloadAssistant(page);
  const model = page.getByRole('combobox', { name: 'Model for this question' });
  await expect(model).toHaveValue('ollama|llama3.2');
  // Both saved models first, each with its provider; the endpoint that can't be reached says it listed nothing more.
  await expect(model.locator('optgroup[label="Your models"] option')).toHaveText([
    'Ollama (on your machine), llama3.2',
    'Other OpenAI-compatible, second-model',
  ]);
  await expect(model.locator('optgroup[label="Other OpenAI-compatible"] option')).toHaveText([
    'Couldn’t list more models',
  ]);
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('What is my net worth?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answers = page.locator('.assistant-message.assistant');
  // Whose answer is said once it has finished: wait for that, not for the model's name, which the "Answer again"
  // choices inside the message already carry.
  await expect(answers.first()).toContainText(/looked at: Net worth/i, { timeout: 15_000 });
  await expect(answers.first().locator('.assistant-byline')).toHaveAttribute(
    'title',
    'Ollama (on your machine), llama3.2',
  );
  await expect(answers.first().locator('.assistant-byline')).toContainText('llama3.2');
  // Answered by the other model: the question isn't repeated.
  await page
    .getByRole('combobox', { name: 'Ask another model' })
    .selectOption({ label: 'Answer again with Other OpenAI-compatible, second-model' });
  await expect(answers).toHaveCount(2);
  await expect(answers.nth(1)).toContainText('Also answered by Other OpenAI-compatible, second-model');
  await expect(answers.nth(1)).toContainText(/looked at: Net worth/i, { timeout: 15_000 });
  await expect(page.locator('.assistant-message.user')).toHaveCount(1);
  const group = page.getByRole('group', { name: '2 answers to compare' });
  const compared = group.locator('.assistant-message');
  await expect(compared).toHaveCount(2);
  const [left, right] = [await compared.nth(0).boundingBox(), await compared.nth(1).boundingBox()];
  if (((await group.boundingBox())?.width ?? 0) >= 2 * 280 + 12) {
    expect(Math.abs((left?.y ?? 0) - (right?.y ?? 1))).toBeLessThan(2);
  } else {
    expect(right?.y ?? 0).toBeGreaterThan(left?.y ?? 0);
  }
  // The next question goes to the model chosen for it, and the choice is remembered on this device.
  await model.selectOption('custom|second-model');
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('And now?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(answers).toHaveCount(3);
  await expect(answers.nth(2)).toContainText('Other OpenAI-compatible, second-model');
  await expect(page.getByText(/Sent only to Other OpenAI-compatible/)).toBeVisible();
  await reloadAssistant(page);
  await expect(page.getByRole('combobox', { name: 'Model for this question' })).toHaveValue('custom|second-model');
  const threads = await conversations(page);
  await expect(
    threads.getByRole('region', { name: 'Today' }).getByRole('button', { name: /^What is my net worth\?/ }),
  ).toBeVisible();
});

test('stop while it writes keeps the words, and a suggested next question asks with one click', async ({ page }) => {
  test.setTimeout(60_000);
  await setUpAssistant(page);
  await reloadAssistant(page);
  await expect(page.getByRole('heading', { name: 'What would you like to know?' })).toBeInViewport({ ratio: 1 });
  const box = page.getByRole('textbox', { name: 'Your question', exact: true });
  await box.fill('Tell me slowly about my spending');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const writing = page.locator('.assistant-message.writing');
  await expect(writing).toContainText('word2');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer).toContainText('Stopped');
  await expect(answer).toContainText('word0');
  await expect(writing).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeVisible();
  await expect
    .poll(async () => JSON.stringify(await (await page.request.post('/api/assistant/threads', { data: {} })).json()))
    .toContain('Tell me slowly');
  await reloadAssistant(page);
  await (
    await conversations(page)
  )
    .getByRole('button', { name: /Tell me slowly/ })
    .first()
    .click();
  await expect(page.locator('.assistant-message.assistant').last()).toContainText('Stopped');
  await box.fill('What is my net worth?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const next = page.getByRole('group', { name: 'Ask next' });
  await expect(next.getByRole('button')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.assistant-message.assistant').last()).not.toContainText('followups');
  await next.getByRole('button', { name: 'Which account grew the most?' }).click();
  await expect(page.locator('.assistant-message.user p').last()).toHaveText('Which account grew the most?');
  await expect(page.locator('.assistant-message.assistant')).toHaveCount(3);
  await page.getByRole('button', { name: 'Answer again', exact: true }).click({ timeout: 15_000 });
  await expect(page.locator('.assistant-message.assistant')).toHaveCount(4);
  await expect(page.locator('.assistant-message.user')).toHaveCount(3);
  // Editing the last question replaces it and both its answers; Cancel leaves it be.
  await page.getByRole('button', { name: 'Edit question' }).click({ timeout: 15_000 });
  await expect(box).toHaveValue('Which account grew the most?');
  await expect(page.getByRole('status').filter({ hasText: 'Editing your last question' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(box).toHaveValue('');
  await page.getByRole('button', { name: 'Edit question' }).click();
  await box.fill('Which account grew the most this year?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.assistant-message.user p').last()).toHaveText('Which account grew the most this year?');
  await expect(page.locator('.assistant-message.assistant')).toHaveCount(3);
  await expect(page.locator('.assistant-message.user')).toHaveCount(3);
  await reloadAssistant(page);
  await (
    await conversations(page)
  )
    .getByRole('button', { name: /Tell me slowly/ })
    .first()
    .click();
  await expect(page.locator('.assistant-message.user p').last()).toHaveText('Which account grew the most this year?');
  await expect(page.locator('.assistant-message.assistant')).toHaveCount(3);
});

test('ask by voice: a notice first, then the words go into the box after what is typed, to check and send', async ({
  page,
}) => {
  test.setTimeout(60_000);
  // Stand-ins for the browser's speech services in this page: recognition hears one question, synthesis records
  // what it would say.
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const spoken: string[] = [];
    w.__spoken = spoken;
    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((event: unknown) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        const heard = (text: string, isFinal: boolean) =>
          this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal })] });
        setTimeout(() => heard('What is my', false), 100);
        setTimeout(() => {
          heard('What is my net worth?', true);
          this.onend?.();
        }, 300);
      }
      stop() {
        this.onend?.();
      }
      abort() {
        this.onend?.();
      }
    }
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
    w.SpeechSynthesisUtterance = class {
      text: string;
      lang = '';
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    };
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak: (u: { text: string }) => spoken.push(u.text), cancel: () => {} },
    });
  });
  await loadWorkspace(page);
  await setUpAssistant(page);
  await reloadAssistant(page);
  const box = page.getByRole('textbox', { name: /question/i });
  await page.getByRole('button', { name: 'Ask by voice' }).click();
  const notice = page.getByRole('dialog', { name: 'Ask by voice' });
  await expect(notice).toContainText('Chrome and Edge send your voice');
  await notice.getByRole('button', { name: 'Use the microphone' }).click();
  // Into the box, not sent: nothing is asked until Ask is pressed.
  await expect(box).toHaveValue('What is my net worth?');
  await expect(box).toBeFocused();
  await expect(page.locator('.assistant-message.user')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.assistant-message.user p').last()).toHaveText('What is my net worth?');
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer).toContainText(/looked at: Net worth/i, { timeout: 15_000 });
  // Not read aloud by itself; its button reads words only: no table rows, chart or suggested questions.
  expect(await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.length)).toBe(0);
  await answer.getByRole('button', { name: 'Read aloud' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' ')))
    .toContain('net worth');
  const said = await page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken.join(' '));
  expect(said).not.toMatch(/\||```|"type"|Which account grew/);
  await expect(answer.getByRole('button', { name: 'Stop reading' })).toBeVisible();
  // Agreed once on this device, so the microphone listens straight away, after what is already typed.
  await reloadAssistant(page);
  await box.fill('Quickly:');
  await page.getByRole('button', { name: 'Ask by voice' }).click();
  await expect(page.getByRole('dialog', { name: 'Ask by voice' })).toHaveCount(0);
  await expect(box).toHaveValue('Quickly: What is my net worth?');
});

test('the models a provider offers are listed under its name, and the one picked answers that question', async ({
  page,
}) => {
  await setUpAssistant(page);
  // The provider's own model list, as the server relays it.
  await page.route('**/api/assistant/models', route =>
    route.fulfill({
      json:
        (route.request().postDataJSON() as { id: string }).id === 'ollama'
          ? {
              models: [{ id: 'qwen3:8b', name: 'qwen3:8b' }],
            }
          : { models: [] },
    }),
  );
  const sent: { provider?: string; model?: string }[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/assistant/ask')) sent.push(request.postDataJSON());
  });
  await reloadAssistant(page);
  const model = page.getByRole('combobox', { name: 'Model for this question' });
  // The saved model first, under Your models; the provider's others below, each once.
  await expect(model.locator('optgroup[label="Your models"] option')).toHaveText(['llama3.2']);
  await expect(model.locator('optgroup[label="Ollama (on your machine)"] option')).toHaveText(['qwen3:8b']);
  expect(
    await model.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value)),
  ).toContain('ollama|llama3.2');
  await model.selectOption('ollama|qwen3:8b');
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('What is my net worth?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const answers = page.locator('.assistant-message.assistant');
  await expect(answers.last()).toContainText('qwen3:8b');
  expect(sent.at(-1)).toMatchObject({ provider: 'ollama', model: 'qwen3:8b' });
  // Answering again keeps the model that wrote the answer, not the saved one.
  await page.getByRole('button', { name: 'Answer again', exact: true }).click({ timeout: 15_000 });
  await expect(answers).toHaveCount(2);
  expect(sent.at(-1)).toMatchObject({ provider: 'ollama', model: 'qwen3:8b', again: true });
  await expect(answers.last()).toContainText('qwen3:8b');
  await reloadAssistant(page);
  await expect(page.getByRole('combobox', { name: 'Model for this question' })).toHaveValue('ollama|qwen3:8b');
  const setup = await (await page.request.post('/api/assistant/providers', { data: {} })).json();
  expect(setup.providers.find((p: { id: string }) => p.id === 'ollama').model).toBe('llama3.2');
});

test('in Settings a model is a choice to press from what the provider offers; only a local one can be typed', async ({
  page,
}) => {
  await setUpAssistant(page);
  await page.route('**/api/assistant/models', route => {
    const id = (route.request().postDataJSON() as { id: string }).id;
    return route.fulfill({
      json:
        id === 'ollama'
          ? {
              models: [
                { id: 'llama3.2', name: 'llama3.2' },
                { id: 'qwen3:8b', name: 'qwen3:8b' },
              ],
            }
          : {
              reason: 'key',
              models: [
                { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
                { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
              ],
            },
    });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/settings/assistant');
  const ollama = page.locator('.ai-provider').filter({ hasText: 'Ollama (on your machine)' });
  // Closed, the row says which model it answers with.
  await expect(ollama.locator('.ai-provider-name small')).toHaveText('llama3.2');
  await ollama.getByRole('button', { name: /^Edit/ }).click();
  const models = ollama.getByRole('radiogroup', { name: 'Model', exact: true });
  await expect(models.getByRole('radio')).toHaveCount(2);
  await expect(models.getByRole('radio', { name: 'llama3.2' })).toBeChecked();
  await expect(ollama.getByRole('combobox')).toHaveCount(0);
  await models.getByRole('radio', { name: 'qwen3:8b' }).click();
  await ollama.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(async () => {
      const setup = await (await page.request.post('/api/assistant/providers', { data: {} })).json();
      return setup.providers.find((p: { id: string }) => p.id === 'ollama').model;
    })
    .toBe('qwen3:8b');
  await expect(ollama.locator('.ai-provider-name small')).toHaveText('qwen3:8b');
  // No key yet: the provider's usual models are still choices.
  const claude = page.locator('.ai-provider').filter({ hasText: 'Anthropic (Claude)' });
  await claude.getByRole('button', { name: /^(Set up|Edit)/ }).click();
  await expect(claude.getByRole('radio', { name: /Claude Sonnet 5\.5/ })).toBeVisible();
  await expect(claude.getByRole('textbox', { name: /Model/ })).toHaveCount(0);
});

test('an answer stopped while it writes is labelled with the model chosen for it', async ({ page }) => {
  test.setTimeout(60_000);
  await setUpAssistant(page);
  await page.route('**/api/assistant/models', route =>
    route.fulfill({
      json:
        (route.request().postDataJSON() as { id: string }).id === 'ollama'
          ? { models: [{ id: 'qwen3:8b', name: 'qwen3:8b' }] }
          : { models: [] },
    }),
  );
  await reloadAssistant(page);
  await page.getByRole('combobox', { name: 'Model for this question' }).selectOption('ollama|qwen3:8b');
  await page.getByRole('textbox', { name: 'Your question', exact: true }).fill('Tell me slowly about my spending');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.assistant-message.writing')).toContainText('word2');
  await expect(page.locator('.assistant-message.writing .assistant-from')).toContainText('qwen3:8b');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  const answer = page.locator('.assistant-message.assistant').last();
  await expect(answer).toContainText('Stopped');
  await expect(answer).toContainText('qwen3:8b');
  await expect(answer).not.toContainText('llama3.2');
});

test('an OpenAI-compatible provider is set up from its address and model', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/settings/assistant');
  const custom = page.locator('.ai-provider').filter({ hasText: 'Other OpenAI-compatible' });
  await custom.getByRole('button', { name: /^(Set up|Edit)/ }).click();
  const address = custom.getByRole('textbox', { name: 'Address', exact: true });
  await expect(address).toBeVisible();
  await address.fill('http://127.0.0.1:9/v1');
  await custom.getByRole('textbox', { name: /^Model/ }).fill('sample-model');
  await custom.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(custom.locator('.ai-provider-name small')).toHaveText('sample-model');
  // Kept: a page opened afresh shows the address again.
  await page.reload();
  await custom.getByRole('button', { name: /^Edit/ }).click();
  await expect(address).toHaveValue('http://127.0.0.1:9/v1');
});

test('on a phone, Back closes the assistant however it was opened, and leaves the page where it was', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sheet = page.getByRole('dialog', { name: 'Assistant' });
  await setUpAssistant(page);
  await page.goto('/#/cash-flow');
  await page
    .getByRole('button', { name: /assistant/i })
    .locator('visible=true')
    .first()
    .click();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/#\/cash-flow$/);
  // Opened from a link to it: over Overview, and Back closes it there.
  await page.goto('/#/assistant');
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/#\/overview$|#\/?$/);
});

test('Shift A opens the assistant with the keyboard inside it, so Escape closes it again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/overview');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const panel = page.getByRole('dialog', { name: 'Assistant' });
  await page.keyboard.press('Shift+A');
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

// The model picker in each state a provider's listing can be in, with made-up keys and listings only.
for (const [width, scheme] of [
  [390, 'dark'],
  [1280, 'light'],
] as const) {
  test(`the model picker says what the listing proved, keeps the saved model, and finds one in a long list, at ${width} px`, async ({
    page,
  }) => {
    for (const data of [
      { id: 'anthropic', key: 'sk-ant-synthetic-test-key', model: 'claude-opus-5-5', active: true },
      { id: 'openai', key: 'sk-synthetic-test-key', model: 'gpt-retired-model' },
    ]) {
      expect((await page.request.post('/api/assistant/configure', { data })).ok()).toBeTruthy();
    }
    const long = Array.from({ length: 80 }, (_, i) => ({
      id: `example-model-${i}-with-a-rather-long-identifier-2026-12-01`,
      name: `Example model ${i} with a long display name for testing`,
    }));
    await page.route('**/api/assistant/models', route => {
      const id = (route.request().postDataJSON() as { id: string }).id;
      return route.fulfill({
        json:
          id === 'anthropic'
            ? { reason: 'refused', models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }] }
            : id === 'openai'
              ? { models: long }
              : { reason: 'unreachable', models: [] },
      });
    });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/settings/assistant');
    // The default provider is asked once its row opens; its key was turned away, which "Default" doesn't hide.
    const claude = page.locator('.ai-provider').filter({ hasText: 'Anthropic (Claude)' });
    await expect(claude.locator('.ai-provider-head')).toContainText('Default');
    await claude.getByRole('button', { name: /^Edit/ }).click();
    await expect(claude.locator('.ai-provider-head')).toContainText('Default');
    await expect(claude.locator('.ai-provider-head')).toContainText('Key turned away');
    await expect(claude.getByText('The provider turned this key away, so these are its usual models.')).toBeVisible();
    // Closed again, the row still says so, and names the model by its listed name.
    await claude.getByRole('button', { name: /^Edit/ }).click();
    await expect(claude.locator('.ai-provider-head')).toContainText('Key turned away');
    await expect(claude.locator('.ai-provider-name small')).toHaveText('Claude Opus 5.5');
    // A saved model the provider no longer lists stays the choice, first, and checked.
    const openai = page
      .locator('.ai-provider')
      .filter({ hasText: /OpenAI/ })
      .first();
    await openai.getByRole('button', { name: /^Edit/ }).click();
    const models = openai.getByRole('radiogroup', { name: 'Model', exact: true });
    await expect(models.getByRole('radio').first()).toHaveAccessibleName(/gpt-retired-model/);
    await expect(models.getByRole('radio', { name: /gpt-retired-model/ })).toBeChecked();
    // A long list is searched and shown a part at a time.
    await expect(models.getByRole('radio')).toHaveCount(6);
    await openai.getByRole('button', { name: /more/i }).click();
    await expect(models.getByRole('radio')).toHaveCount(66);
    await openai.getByRole('textbox', { name: 'Find a model' }).fill('model 42 ');
    await expect(models.getByRole('radio')).toHaveCount(1);
    await openai.getByRole('textbox', { name: 'Find a model' }).fill('model 4');
    // The arrows choose; the focused choice is the chosen one.
    await models.getByRole('radio').first().click();
    await page.keyboard.press('ArrowDown');
    const second = models.getByRole('radio').nth(1);
    await expect(second).toBeFocused();
    await expect(second).toBeChecked();
    await expect(models.getByRole('radio', { checked: true })).toHaveCount(1);
    expect(await fitsWidth(page)).toBeTruthy();
    // Saved, the closed row names it.
    const picked = (await second.locator('strong').innerText()).trim();
    await openai.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(openai.locator('.ai-provider-name small')).toHaveText(picked);
  });
}

// Another tab or device saves this provider's model: an untouched form follows it, so Save never writes the old one
// back; a form with edits keeps them and says what was saved elsewhere, with a way to take that instead.
test('a provider saved elsewhere: an untouched form follows it, an edited one says so', async ({ page }) => {
  const configure = (data: Record<string, unknown>) => page.request.post('/api/assistant/configure', { data });
  const savedModel = async () =>
    (await (await page.request.post('/api/assistant/providers', { data: {} })).json()).providers.find(
      (p: { id: string }) => p.id === 'openai',
    ).model;
  expect((await configure({ id: 'openai', key: 'sk-synthetic-test-key', model: 'model-a' })).ok()).toBeTruthy();
  await page.route('**/api/assistant/models', route =>
    route.fulfill({
      json: { models: ['model-a', 'model-b', 'model-c'].map(id => ({ id, name: id })) },
    }),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/settings/assistant');
  const openai = page
    .locator('.ai-provider')
    .filter({ hasText: /OpenAI/ })
    .first();
  await expect(openai.locator('.ai-provider-name small')).toHaveText('model-a');
  // Saved elsewhere while this page was open, before the row was opened here.
  expect((await configure({ id: 'openai', model: 'model-b' })).ok()).toBeTruthy();
  await openai.getByRole('button', { name: /^Edit/ }).click();
  const models = openai.getByRole('radiogroup', { name: 'Model', exact: true });
  await expect(models.getByRole('radio', { name: 'model-b' })).toBeChecked();
  await openai.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(openai.getByRole('radiogroup')).toHaveCount(0);
  expect(await savedModel()).toBe('model-b');
  await expect(openai.locator('.ai-provider-name small')).toHaveText('model-b');
  // An edit here, then another save elsewhere: the edit stays, and the row says what was saved.
  await openai.getByRole('button', { name: /^Edit/ }).click();
  await models.getByRole('radio', { name: 'model-c' }).click();
  expect((await configure({ id: 'openai', model: 'model-a' })).ok()).toBeTruthy();
  await openai.getByRole('button', { name: /^Edit/ }).click();
  await openai.getByRole('button', { name: /^Edit/ }).click();
  const note = openai.getByRole('status').filter({ hasText: 'Saved elsewhere since this opened' });
  await expect(note).toContainText('model-a');
  await expect(models.getByRole('radio', { name: 'model-c' })).toBeChecked();
  await note.getByRole('button', { name: 'Use what was saved' }).click();
  await expect(models.getByRole('radio', { name: 'model-a' })).toBeChecked();
  await expect(note).toHaveCount(0);
  // A save from this form is never taken for one made elsewhere.
  await models.getByRole('radio', { name: 'model-c' }).click();
  await openai.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(savedModel).toBe('model-c');
  await openai.getByRole('button', { name: /^Edit/ }).click();
  await expect(models.getByRole('radio', { name: 'model-c' })).toBeChecked();
  await expect(openai.getByText('Saved elsewhere since this opened')).toHaveCount(0);
});

// A read of the setup asked for before a save, answering after it, never brings the older model back: the closed row
// keeps the saved one, and Save pressed again before the next read answers still sends it.
test('a slow read from before a save never undoes the save', async ({ page }) => {
  const configure = (data: Record<string, unknown>) => page.request.post('/api/assistant/configure', { data });
  const savedModel = async () =>
    (await (await page.request.post('/api/assistant/providers', { data: {} })).json()).providers.find(
      (p: { id: string }) => p.id === 'openai',
    ).model;
  expect((await configure({ id: 'openai', key: 'sk-synthetic-test-key', model: 'model-a' })).ok()).toBeTruthy();
  await page.route('**/api/assistant/models', route =>
    route.fulfill({ json: { models: ['model-a', 'model-b'].map(id => ({ id, name: id })) } }),
  );
  // The first read (opening the page) answers at once; the ones after it wait until let go.
  const held: (() => void)[] = [];
  let reads = 0;
  await page.route('**/api/assistant/providers', async route => {
    if (++reads === 1) return route.continue();
    const answer = await route.fetch();
    await new Promise<void>(release => held.push(release));
    await route.fulfill({ response: answer }).catch(() => {});
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/#/settings/assistant');
  const openai = page
    .locator('.ai-provider')
    .filter({ hasText: /OpenAI/ })
    .first();
  await expect(openai.locator('.ai-provider-name small')).toHaveText('model-a');
  await openai.getByRole('button', { name: /^Edit/ }).click();
  await expect.poll(() => held.length).toBe(1);
  const models = openai.getByRole('radiogroup', { name: 'Model', exact: true });
  await models.getByRole('radio', { name: 'model-b' }).click();
  await openai.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(openai.locator('.ai-provider-name small')).toHaveText('model-b');
  expect(await savedModel()).toBe('model-b');
  // The read asked for before the save answers now, with model-a.
  held[0]!();
  await page.waitForTimeout(300);
  await expect(openai.locator('.ai-provider-name small')).toHaveText('model-b');
  // Opened again, its own read held: Save straight away still sends model-b.
  await openai.getByRole('button', { name: /^Edit/ }).click();
  await expect.poll(() => held.length).toBe(2);
  await expect(models.getByRole('radio', { name: 'model-b' })).toBeChecked();
  await openai.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(openai.getByRole('radiogroup')).toHaveCount(0);
  expect(await savedModel()).toBe('model-b');
  held[1]!();
});

test('AI providers come before asking from Signal, so an opened provider’s key is in sight', async ({ page }) => {
  await page.goto('/#/settings/assistant');
  const providers = page.locator('.ai-providers');
  await expect(providers).toBeVisible();
  const signal = page.getByText('Ask from Signal', { exact: true }).first();
  await expect(signal).toBeVisible();
  expect((await signal.boundingBox())!.y).toBeGreaterThan((await providers.boundingBox())!.y);
});

test('a provider that couldn’t be put to use says so, with its row closed', async ({ page }) => {
  const provider = (id: string, name: string) => ({
    id,
    name,
    local: false,
    needsKey: true,
    hasKey: true,
    ready: true,
    model: 'model-a',
    defaultModel: 'model-a',
    base: null,
    keyUrl: null,
  });
  await page.route('**/api/assistant/providers', route =>
    route.fulfill({
      json: { active: 'openai', providers: [provider('openai', 'OpenAI'), provider('mistral', 'Mistral')] },
    }),
  );
  await page.route('**/api/assistant/configure', route => route.fulfill({ status: 500, json: { error: 'Not now.' } }));
  await page.goto('/#/settings/assistant');
  const row = page.locator('.ai-provider', { hasText: 'Mistral' });
  await row.getByRole('button', { name: 'Make default', exact: true }).click();
  await expect(row.getByRole('alert')).toHaveText('Not now.');
  await expect(page.locator('.ai-provider', { hasText: 'OpenAI' })).toContainText('Default');
});

test('searching the conversations shows where the keyboard is', async ({ page }) => {
  await setUpAssistant(page);
  const threads = Array.from({ length: 6 }, (_, n) => ({
    id: `thread-${n}`,
    title: `Question ${n + 1}`,
    updatedAt: '2026-10-20T08:00:00.000Z',
  }));
  await page.route('**/api/assistant/threads', route => route.fulfill({ json: threads }));
  const search = (await conversations(page)).getByRole('searchbox', { name: 'Search conversations' });
  await search.focus();
  const ring = () => search.locator('..').evaluate(box => getComputedStyle(box).outlineStyle);
  await expect.poll(ring).toBe('solid');
  await search.fill('Question 3');
  await expect(page.getByRole('button', { name: /^Question 1/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Question 3/ })).toBeVisible();
});
