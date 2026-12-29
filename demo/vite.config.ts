// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Builds the website's live demo (npm run build:demo) into docs/.vitepress/dist/demo, after the website itself.
import { fileURLToPath } from 'node:url';

import { defineConfig, mergeConfig } from 'vite';

import { ENDPOINT } from '../server/markets/fx.mjs';
import app from '../vite.config';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const SYSTEM = 'assert/strict|async_hooks|dns/promises|fs|http|https|net|os|path|stream|util|worker_threads|zlib';
const LEFT_OUT = '@anthropic-ai/sdk|exceljs|jszip|nodemailer|xlsx';

/** The day's exchange rates, so the demo can convert without asking anyone; without them it says a rate is missing. */
async function rates() {
  try {
    const answer = await fetch(ENDPOINT, { signal: AbortSignal.timeout(12_000) });
    return answer.ok ? { url: ENDPOINT, body: await answer.text() } : null;
  } catch {
    return null;
  }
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
        name: 'demo-entry',
        transformIndexHtml: { order: 'pre', handler: (html: string) => html.replace('/src/main.tsx', '/demo/main.ts') },
      },
    ],
    worker: { format: 'es' },
    build: { target: 'es2024', outDir: at('../docs/.vitepress/dist/demo'), emptyOutDir: true },
  }),
);
