// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The pictures in the README (PNG) and on the website (WebP), from a throwaway server with an empty data folder, so
// they only ever show sample data. The logos come from the services the app itself uses, so it needs the internet.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

import { freePort, sampleReady } from './lib/sampleserver.mjs';

const README = 'docs/screenshots';
const SITE = 'docs/.vitepress/theme/shots';
const MARKS = 'docs/.vitepress/theme/marks';
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const THEMES = ['light', 'dark'];
const README_SHOTS = [
  { name: 'overview-light', path: 'overview', theme: 'light', size: DESKTOP },
  { name: 'cashflow-light', path: 'cash-flow', theme: 'light', size: DESKTOP },
  { name: 'overview-dark', path: 'overview', theme: 'dark', size: DESKTOP },
  { name: 'overview-phone', path: 'overview', theme: 'light', size: PHONE },
];
const SITE_PAGES = [
  { path: 'overview', sizes: [DESKTOP, PHONE] },
  { path: 'cash-flow', sizes: [PHONE] },
];
/** How wide the website shows a card, so its text is the app's own size there. */
const CARD_WIDTH = 600;
/** Single cards, found by their heading. */
const SITE_CARDS = [
  { name: 'holdings', path: 'investments', heading: 'Holdings' },
  { name: 'usual', path: 'cash-flow', heading: 'Compared with usual' },
  { name: 'recurring', path: 'cash-flow', heading: 'Recurring payments' },
  { name: 'sits', path: 'overview', heading: 'Where it sits' },
  { name: 'growth', path: 'planning/growth', heading: 'Balance over time' },
];
/** Cards only Advanced shows. */
const SITE_ADVANCED_CARDS = [
  { name: 'days', path: 'investments', heading: 'Day by day' },
  { name: 'dividends', path: 'investments', heading: 'Dividends', now: true },
  { name: 'risk', path: 'investments', heading: 'Risk' },
  { name: 'rent', path: 'planning/choices', heading: 'Rent or buy?' },
];
/** Sources the website shows by their mark, and twice the size it shows them at. */
const SOURCES = ['etoro', 'ibkr', 'trading212', 'binance', 'coinbase', 'kraken'];
const MARK_SIZE = 80;
/** The live demo's own logos (demo/main.ts): the sample's securities and every source with a website. */
const LOGOS = 'demo/logos';
const LOGO_SIZE = 96;
/** What Advanced keeps in the browser: the level, and Investments with every section. */
const ADVANCED = {
  'olvos-detail': 'advanced',
  'olvos-page-layouts': JSON.stringify({ investments: { preset: 'all' } }),
};

/** `npm run screenshots -- marks growth` retakes only those of the website; without names, everything. */
const ONLY = process.argv.slice(2);
const wanted = name => !ONLY.length || ONLY.includes(name);

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const data = await mkdtemp(join(tmpdir(), 'olvos-screenshots-'));
const server = spawn(
  'node',
  [
    '--import',
    new URL('./showcase.mjs', import.meta.url).href,
    '--disable-warning=ExperimentalWarning',
    'server/index.mjs',
  ],
  {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: data, OLVOS_LOGOS: 'on', OLVOS_PRICES: 'off' },
    stdio: 'ignore',
  },
);

/**
 * The page with last month chosen, as a whole month has more to show than one that just began (`now` keeps this month).
 * A new visitor's Simple level, unless `advanced`.
 */
async function open(browser, { path, theme, size, advanced = false, now = false }) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, colorScheme: theme });
  if (advanced) {
    await context.addInitScript(kept => {
      for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
    }, ADVANCED);
  }
  const page = await context.newPage();
  await page.goto(`${BASE}/#/${path}`);
  await page.waitForLoadState('networkidle');
  const previous = page.getByRole('button', { name: 'Previous period' }).locator('visible=true');
  if (!now && (await previous.count())) await previous.first().click();
  await page.waitForLoadState('networkidle');
  await page.mouse.move(0, 0); // nothing looks pressed or hovered in the picture
  await page.waitForTimeout(800); // charts draw in
  return page;
}

/** Playwright writes PNG and JPEG only, so the browser itself makes the WebP. */
/* global Image, document */
async function webp(page, picture, size) {
  const url = await page.evaluate(
    async ([source, side]) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const [width, height] = side ? [side, side] : [image.width, image.height];
      // In a square, a logo that isn't one keeps its shape.
      const fit = Math.min(width / image.width, height / image.height);
      const [w, h] = [image.width * fit, image.height * fit];
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      return canvas.toDataURL('image/webp', 0.9);
    },
    [`data:image/png;base64,${picture.toString('base64')}`, size],
  );
  return Buffer.from(url.split(',')[1], 'base64');
}

/** The marks as the app shows them, from the logo service it asks. */
async function saveMarks(page) {
  await mkdir(MARKS, { recursive: true });
  for (const id of SOURCES) {
    const { default: source } = await import(`../server/connectors/${id}/index.mjs`);
    const query = new URLSearchParams({
      type: 'domain',
      id: new URL(source.manifest.website).hostname.replace(/^www\./, ''),
    });
    const logo = await page.request.get(`${BASE}/api/logo?${query}`);
    if (!logo.ok()) throw Error(`No mark for ${id}.`);
    await writeFile(`${MARKS}/${id}.webp`, await webp(page, await logo.body(), MARK_SIZE));
  }
}

/** One file per ticker or website; a source whose logo isn't found keeps its letters in the demo. */
async function saveLogos(page) {
  await mkdir(LOGOS, { recursive: true });
  const { PORTFOLIOS: sample } = await import('../shared/app/seed.mjs');
  const { connectors } = await import('../server/connectors/index.mjs');
  const asked = new Map();
  for (const { positions, trades } of Object.values(sample)) {
    for (const [id, , kind] of [...positions, ...trades]) asked.set(id, kind === 'Crypto' ? 'crypto' : 'security');
  }
  for (const { manifest } of connectors.values()) {
    if (manifest.website) asked.set(new URL(manifest.website).hostname.replace(/^www\./, ''), 'domain');
  }
  for (const [id, type] of asked) {
    const logo = await page.request.get(`${BASE}/api/logo?${new URLSearchParams({ type, id })}`);
    if (logo.ok()) {
      await writeFile(`${LOGOS}/${id.toLowerCase()}.webp`, await webp(page, await logo.body(), LOGO_SIZE));
    } else if (type === 'domain') {
      process.stdout.write(`No logo for ${id}.\n`);
    } else {
      throw Error(`No logo for ${id}.`);
    }
  }
}

async function photograph(browser, { theme, advanced }) {
  const save = async (page, name, png) => writeFile(`${SITE}/${name}-${theme}.webp`, await webp(page, png));
  // The website says once that the figures are samples, so its pictures leave the app's own notice out.
  const withoutNotice = page =>
    page.getByText('exploring sample data').evaluate(node => {
      let notice = node;
      while (!notice.querySelector('button')) notice = notice.parentElement;
      notice.style.display = 'none';
    });
  for (const { path, sizes } of advanced ? [] : SITE_PAGES) {
    for (const size of sizes) {
      const name = `${path}${size === PHONE ? '-phone' : ''}`;
      if (!wanted(name)) continue;
      const page = await open(browser, { path, theme, size });
      await withoutNotice(page);
      await page.waitForTimeout(300);
      await save(page, name, await page.screenshot());
      await page.context().close();
    }
  }
  for (const { name, path, heading, now } of advanced ? SITE_ADVANCED_CARDS : SITE_CARDS) {
    if (!wanted(name)) continue;
    // A tall window, so the whole card is on screen and no bar covers it.
    for (const [suffix, window] of [
      ['', DESKTOP.width],
      ['-small', PHONE.width],
    ]) {
      const page = await open(browser, { path, theme, size: { width: window, height: 3000 }, advanced, now });
      const heads = page.getByRole('heading', { name: heading, exact: true });
      const card = page.locator('.card').filter({ has: heads }).last();
      // Its own height, not its neighbour's in the same row, and square: the website rounds the corners.
      await card.evaluate(
        (node, width) =>
          Object.assign(node.style, {
            position: 'relative',
            zIndex: '100',
            alignSelf: 'start',
            height: 'auto',
            minHeight: '0',
            border: '0',
            borderRadius: '0',
            boxShadow: 'none',
            ...(width && { width: `${width}px` }),
          }),
        suffix ? 0 : CARD_WIDTH,
      );
      await page.waitForTimeout(600); // charts fit the new width
      await save(page, `${name}${suffix}`, await card.screenshot());
      await page.context().close();
    }
  }
}

try {
  await sampleReady(server, BASE);
  await mkdir(SITE, { recursive: true });
  const browser = await chromium.launch();
  // The first look fetches the logos, which are kept; every picture after it has them.
  const first = await open(browser, { path: 'investments', theme: 'light', size: { width: 1280, height: 3000 } });
  await first.waitForTimeout(8000);
  if (wanted('marks')) await saveMarks(first);
  if (wanted('logos')) await saveLogos(first);
  await first.context().close();
  for (const shot of ONLY.length ? [] : README_SHOTS) {
    const page = await open(browser, shot);
    await page.screenshot({ path: `${README}/${shot.name}.png` });
    await page.context().close();
  }
  // Advanced last: the server keeps the level it was given, and the pictures before it are of what a new visitor sees.
  for (const advanced of [false, true]) {
    for (const theme of THEMES) await photograph(browser, { theme, advanced });
  }
  await browser.close();
} finally {
  server.kill();
  await rm(data, { force: true, recursive: true });
}
