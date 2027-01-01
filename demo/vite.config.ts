// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the website's live demo (npm run build:demo) into docs/.vitepress/dist/demo, after the website itself.
import { fileURLToPath } from 'node:url';

import { defineConfig, mergeConfig } from 'vite';

import { ENDPOINT, historyEndpoint } from '../server/markets/fx.mjs';
import { DAY, utcDay } from '../shared/core/period.mjs';
import app from '../vite.config';
import { packRates } from './rates.mjs';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const SYSTEM = 'assert/strict|async_hooks|dns/promises|fs|http|https|net|os|path|stream|util|worker_threads|zlib';
const LEFT_OUT = '@anthropic-ai/sdk|exceljs|jszip|nodemailer|xlsx';

const PAST_DAYS = 400;

async function ask(url: string) {
  try {
    const answer = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    return answer.ok ? await answer.json() : null;
  } catch {
    return null;
  }
}

/** How long to wait before asking for the rates again: one missed answer doesn't leave the demo without them. */
const PAUSES = [2_000, 5_000];

/** The exchange rates of today and the year before, so the demo can convert without asking anyone. */
async function rates() {
  const codes = new URL(ENDPOINT).searchParams.get('quotes')!.split(',');
  const since = utcDay(new Date(Date.now() - PAST_DAYS * DAY));
  for (let tries = 0; ; tries++) {
    const [latest, rows] = await Promise.all([ask(ENDPOINT), ask(historyEndpoint(codes, since, utcDay(new Date())))]);
    try {
      return { service: ENDPOINT.split('?')[0], ...packRates(latest, rows, codes, since) };
    } catch (error) {
      if (tries < PAUSES.length) {
        await new Promise(resolve => setTimeout(resolve, PAUSES[tries]));
        continue;
      }
      // Published without good rates the demo would be broken, so the website stays as it was until the next try.
      if (process.env.DEMO_NEEDS_RATES) throw error;
      return null;
    }
  }
}

export default defineConfig(async () => {
  const known = await rates();
  return mergeConfig(app, {
    root: at('..'),
    base: '/demo/',
    define: {
      DEMO_RATES: JSON.stringify(known),
      DEMO_EXPIRES: JSON.stringify(known?.expires ?? null),
      'import.meta.env.VITE_DEMO': '"1"',
    },
    resolve: {
      alias: [
        { find: 'node:crypto', replacement: at('./node/crypto.mjs') },
        { find: 'node:sqlite', replacement: at('./node/sqlite.mjs') },
        { find: new RegExp(`^node:(?:${SYSTEM})$`), replacement: at('./node/system.mjs') },
        { find: new RegExp(`^(?:${LEFT_OUT})$`), replacement: at('./node/package.mjs') },
      ],
    },
    plugins: [
      {
        // Its own entry, and no manifest: the sample isn't an app to install.
        name: 'demo-entry',
        transformIndexHtml: {
          order: 'pre',
          handler: (html: string) =>
            html.replace('/src/main.tsx', '/demo/main.ts').replace(/<link rel="manifest".*?>/, ''),
        },
      },
    ],
    worker: { format: 'es' },
    build: { target: 'es2024', outDir: at('../docs/.vitepress/dist/demo'), emptyOutDir: true },
  });
});
