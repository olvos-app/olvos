// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Playwright's `test` with the page's clock at the suite's fixed date, matching the server and the test process.
import { type BrowserContext, type BrowserContextOptions, expect, test as base } from '@playwright/test';

import { demoWorkspace } from '../../shared/app/seed.mjs';
import { TEST_NOW } from '../lib/fixedclock.mjs';
import { closeTestContext } from './browser-lifecycle.mjs';

export * from '@playwright/test';

// Firefox and WebKit abort a reload or a navigation that meets one still settling, even one to the same address
// (Firefox sometimes with its general NS_ERROR_FAILURE). It is tried once more; a page that can't load still fails.
const SETTLING = /NS_BINDING_ABORTED|NS_ERROR_FAILURE|Frame load interrupted|is interrupted by another navigation/;

// The test server is the only real address a page may ask: anything else is a test reaching the network. Names
// reserved for tests (.test, .example, .invalid, localhost) never resolve, so a test may answer them itself.
const OUTSIDE =
  /^(?:https?|wss?):\/\/(?!127\.0\.0\.1(?::\d+)?\/|[^/:]*\.(?:test|example|invalid|localhost)(?::\d+)?\/)/;

// What the page sees of its connection: online unless the test goes offline with context.setOffline. The browser's
// own online and offline events follow the machine's network, so they are held back; events a test sends go through.
type Connection = typeof globalThis & { __testOnline?: boolean };
function connection(online: boolean) {
  const page = globalThis as Connection;
  page.__testOnline = online;
}
function announce(online: boolean) {
  const page = globalThis as Connection;
  page.__testOnline = online;
  dispatchEvent(new Event(online ? 'online' : 'offline'));
}

/** Pages opened from now on start at `now`, with time moving on from there, as the server does (fixedclock.mjs). Only
 *  Date is shifted: Playwright's clock keeps timers against real time, and 2^31 ms (24.8 days) past the suite's date they
 *  never fire. */
export async function startAt(context: BrowserContext, now: string) {
  await context.addInitScript(from => {
    const Real = Date;
    const offset = Real.parse(from) - Real.now();
    class ShiftedDate extends Real {
      constructor(...args: ConstructorParameters<DateConstructor> | []) {
        if (args.length) super(...(args as ConstructorParameters<DateConstructor>));
        else super(Real.now() + offset);
      }
      static now() {
        return Real.now() + offset;
      }
    }
    globalThis.Date = ShiftedDate as DateConstructor;
  }, now);
}

/** Everything a test's browser is given before it opens a page; the requests it returns must stay empty. */
async function prepare(context: BrowserContext) {
  await startAt(context, TEST_NOW);
  await context.addInitScript(() => {
    const page = globalThis as Connection;
    page.__testOnline = true;
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => page.__testOnline });
    for (const type of ['online', 'offline']) {
      addEventListener(type, event => event.isTrusted && event.stopImmediatePropagation(), true);
    }
  });
  const setOffline = context.setOffline.bind(context);
  context.setOffline = async offline => {
    await setOffline(offline);
    // Init scripts run in the order added: pages opened or reloaded from now on start in this state.
    await context.addInitScript(connection, !offline);
    for (const page of context.pages()) await page.evaluate(announce, !offline).catch(() => {});
  };
  const outside: string[] = [];
  context.on('request', request => {
    if (OUTSIDE.test(request.url())) outside.push(request.url());
  });
  // Specs exercise the full interface; a new browser would start Simple. detaillevel.spec.ts clears this itself.
  await context.addInitScript(() => {
    if (!localStorage.getItem('olvos-detail')) localStorage.setItem('olvos-detail', 'advanced');
    // A workspace with one source is asked first whether its figures match; firstlook.spec.ts clears this.
    if (!localStorage.getItem('olvos-first-look')) localStorage.setItem('olvos-first-look', 'done');
    // The sidebar rail is icon-only by default; specs read its labels, so they open it.
    if (!localStorage.getItem('olvos-sidebar')) localStorage.setItem('olvos-sidebar', 'open');
  });
  return outside;
}
function stayedInside(outside: string[]) {
  if (outside.length) throw Error(`The test reached beyond the test server: ${[...new Set(outside)].join(', ')}`);
}

type Fixtures = {
  freshServer: void;
  /** Another browser of the same person: its own storage, with the suite's date and guards. */
  otherBrowser: (options?: BrowserContextOptions) => Promise<BrowserContext>;
};

// Each test starts from an erased server with the sample workspace loaded, so tests run in any order and alone.
export const test = base.extend<Fixtures>({
  freshServer: [
    async ({ request }, use) => {
      const erased = await request.post('/api/erase', { data: { confirm: 'ERASE' }, timeout: 5000 });
      if (!erased.ok()) throw Error(`Could not reset the test server (${erased.status()})`);
      const loaded = await request.post('/api/workspace/replace', {
        data: { confirm: 'REPLACE', workspace: demoWorkspace() },
        timeout: 5000,
      });
      if (!loaded.ok()) throw Error(`Could not load the sample workspace (${loaded.status()})`);
      await use();
    },
    { auto: true },
  ],
  context: [
    async ({ context }, use) => {
      try {
        const outside = await prepare(context);
        await use(context);
        stayedInside(outside);
      } finally {
        await closeTestContext(context);
      }
    },
    { timeout: 10_000 },
  ],
  otherBrowser: async ({ browser, baseURL }, use) => {
    const opened: { context: BrowserContext; outside: string[] }[] = [];
    await use(async options => {
      const context = await browser.newContext({ baseURL, reducedMotion: 'reduce', ...options });
      opened.push({ context, outside: await prepare(context) });
      return context;
    });
    for (const { context } of opened) await closeTestContext(context);
    for (const { outside } of opened) stayedInside(outside);
  },
  page: async ({ page, browserName }, use) => {
    // A spec puts a whole workspace in place by posting it: sent as the deliberate replacement the server asks for.
    // A list of accounts alone is not one, so a spec never thinks it saved one. What the app itself posts is untouched.
    const post = page.request.post.bind(page.request);
    page.request.post = (url, options) => {
      const workspace = options?.data as { transactions?: unknown } | undefined;
      if (!/\/api\/workspace$/.test(url) || !workspace) return post(url, options);
      if (!workspace.transactions) throw Error('Post a whole workspace, with its transactions.');
      return post(`${url}/replace`, { ...options, data: { confirm: 'REPLACE', workspace } });
    };
    const send = page.goto.bind(page);
    // WebKit on Linux now and then never starts a load it is asked for: the address stays where it was. Asked again, it
    // loads at once. A load that has started is left its full time.
    const goto: Page['goto'] = async (url, options) => {
      if (browserName !== 'webkit' || process.platform !== 'linux') return send(url, options);
      const before = page.url();
      try {
        return await send(url, { ...options, timeout: 8000 });
      } catch (error) {
        if ((error as Error).name !== 'TimeoutError') throw error;
        if (page.url() === before) return send(url, options);
        await page.waitForLoadState(options?.waitUntil === 'domcontentloaded' ? 'domcontentloaded' : 'load');
        return null;
      }
    };
    page.goto = async (url, options) => {
      try {
        return await goto(url, options);
      } catch (error) {
        if (!SETTLING.test((error as Error).message)) throw error;
        await page.waitForLoadState('domcontentloaded');
        return goto(url, options);
      }
    };
    const reload = page.reload.bind(page);
    page.reload = async options => {
      // A dialog just closed takes its step out of the history a moment later (src/lib/dialogsteps.ts); a reload sent
      // before then is cancelled by that step back, which no person is quick enough to meet. Wait for it, briefly.
      await expect
        .poll(() => page.evaluate(() => (window.history.state as { dialogs?: number } | null)?.dialogs ?? 0), {
          timeout: 2000,
        })
        .toBe(0)
        .catch(() => undefined);
      try {
        return await reload(options);
      } catch (error) {
        if (!SETTLING.test((error as Error).message)) throw error;
        // A second reload would meet the same load: let it finish, then load the page cleanly.
        await page.waitForLoadState('domcontentloaded');
        const url = page.url();
        await page.goto('about:blank');
        return page.goto(url, options);
      }
    };
    await use(page);
  },
});
