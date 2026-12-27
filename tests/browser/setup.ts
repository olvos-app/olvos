// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What most specs begin with and check: a workspace put in place, and a page that fits its screen.
import { demoWorkspace } from '../../shared/app/seed.mjs';
import { expect, type Page } from './clock';

/** A workspace of one's own with nothing in it yet. */
export const EMPTY = { version: 1, demo: false, accounts: [], transactions: [] };

/** Replaces the server's whole workspace (the sample when none is given); a refused one stops the test here. */
export async function loadWorkspace(page: Page, workspace: object = demoWorkspace()) {
  const saved = await page.request.post('/api/workspace', { data: workspace });
  expect(saved.ok(), await saved.text()).toBeTruthy();
}

/** Switches the assistant on with the test server's synthetic model: nothing is sent anywhere. */
export async function setUpAssistant(page: Page) {
  const data = { id: 'ollama', model: 'llama3.2', active: true };
  expect((await page.request.post('/api/assistant/configure', { data })).ok()).toBeTruthy();
}

/** Nothing reaches past the screen's edge, which would scroll the whole page sideways. */
export const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** Reads a position or size until it has stopped changing: three readings in a row alike. */
export async function atRest<T>(page: Page, read: () => Promise<T>) {
  let last = await read();
  for (let alike = 0; alike < 3;) {
    await page.waitForTimeout(120);
    const next = await read();
    alike = JSON.stringify(next) === JSON.stringify(last) ? alike + 1 : 0;
    last = next;
  }
  return last;
}
