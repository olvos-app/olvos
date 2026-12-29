// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the website's live demo (npm run build:demo) into docs/.vitepress/dist/demo, after the website itself.
import { fileURLToPath } from 'node:url';

import { defineConfig, mergeConfig } from 'vite';

import { ENDPOINT, historyEndpoint } from '../server/markets/fx.mjs';
import { DAY, utcDay } from '../shared/core/period.mjs';
import app from '../vite.config';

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

/**
 * The exchange rates of today and the year before, so the demo can convert without asking anyone; without them it says
 * a rate is missing. Past ones are kept as a list of days and each currency's rates on them, a tenth of the size.
 */
async function rates() {
  const codes = new URL(ENDPOINT).searchParams.get('quotes')!.split(',');
  const since = utcDay(new Date(Date.now() - PAST_DAYS * DAY));
  const [latest, rows] = await Promise.all([ask(ENDPOINT), ask(historyEndpoint(codes, since, utcDay(new Date())))]);
  // Published without rates the demo would be broken, so the website stays as it was until the next try.
  if ((!latest || !rows) && process.env.DEMO_NEEDS_RATES) throw Error('The exchange rates could not be read.');
  if (!latest) return null;
  const days = [...new Set<string>((rows ?? []).map((row: { date: string }) => row.date))].sort();
  const past = Object.fromEntries(codes.map(code => [code, days.map((): number | null => null)]));
  const at = new Map(days.map((day, i) => [day, i]));
  for (const { date, quote, rate } of rows ?? []) past[quote][at.get(date)!] = rate;
  return { service: ENDPOINT.split('?')[0], latest, days, past };
}

export default defineConfig(async () =>
  mergeConfig(app, {
    root: at('..'),
    base: '/demo/',
    define: { DEMO_RATES: JSON.stringify(await rates()), 'import.meta.env.VITE_DEMO': '"1"' },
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
  }),
);
