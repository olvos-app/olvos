#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Renders every app icon and splash screen (browser, installable, Android, iOS) from the mark below; run after
// changing it. The mark: one circle cut level into equal halves, yellow over green (as in src/components/identity/Logo.tsx).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUN = '#f2bf2a';
const FIELD = '#5e7f1e';
const PAPER = '#f4eedb'; // the tile behind the mark
const SPLASH = '#eeebe1'; // the app's light background

/** The mark, `share` of a `size` square across, centred on a background (none, a rounded tile, a circle or full). */
function picture(size, share, background = 'none') {
  const d = 46 * 2; // the mark's circle is 92 wide in its 100 box
  const scale = (size * share) / d;
  const offset = size / 2 - 50 * scale;
  const back = {
    none: '',
    full: `<rect width="${size}" height="${size}" fill="${PAPER}"/>`,
    tile: `<rect width="${size}" height="${size}" rx="${size * 0.225}" fill="${PAPER}"/>`,
    circle: `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${PAPER}"/>`,
  }[background];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${back}` +
    `<g transform="translate(${offset} ${offset}) scale(${scale})">` +
    `<path d="M4.27 45A46 46 0 0 1 95.73 45Z" fill="${SUN}"/><path d="M4.27 55A46 46 0 0 0 95.73 55Z" fill="${FIELD}"/>` +
    `</g></svg>`
  );
}

/** A splash screen: the mark small in the middle of the app's background. */
function splash(width, height) {
  const size = Math.round(Math.min(width, height) * 0.2);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<rect width="${width}" height="${height}" fill="${SPLASH}"/>` +
    `<g transform="translate(${(width - size) / 2} ${(height - size) / 2})">${picture(size, 1)}</g></svg>`
  );
}

const android = 'mobile/android/app/src/main/res';
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const splashes = { mdpi: [480, 320], hdpi: [800, 480], xhdpi: [1280, 720], xxhdpi: [1600, 960], xxxhdpi: [1920, 1280] };

const files = [
  ['public/icon-192.png', picture(192, 0.62, 'tile')],
  ['public/icon-512.png', picture(512, 0.62, 'tile')],
  // The maskable safe zone is the centre circle of 80% of the width.
  ['public/icon-maskable-512.png', picture(512, 0.56, 'full')],
  // iOS rounds the corners itself and wants no transparency.
  ['public/apple-touch-icon.png', picture(180, 0.62, 'full')],
  ['mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', picture(1024, 0.62, 'full')],
  ...['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'].map(name => [
    `mobile/ios/App/App/Assets.xcassets/Splash.imageset/${name}`,
    splash(2732, 2732),
  ]),
  [`${android}/drawable/splash.png`, splash(480, 320)],
  ...Object.entries(densities).flatMap(([density, x]) => [
    [`${android}/mipmap-${density}/ic_launcher.png`, picture(48 * x, 0.62, 'tile')],
    [`${android}/mipmap-${density}/ic_launcher_round.png`, picture(48 * x, 0.6, 'circle')],
    // Adaptive icons: a 108dp layer whose middle 66dp always shows; the background colour is in values/.
    [`${android}/mipmap-${density}/ic_launcher_foreground.png`, picture(108 * x, 0.46)],
    [`${android}/drawable-land-${density}/splash.png`, splash(...splashes[density])],
    [`${android}/drawable-port-${density}/splash.png`, splash(...[...splashes[density]].reverse())],
  ]),
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [file, svg] of files) {
    const [, width, height] = svg.match(/width="(\d+(?:\.\d+)?)" height="(\d+(?:\.\d+)?)"/).map(Number);
    await page.setViewportSize({ width: Math.round(width), height: Math.round(height) });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await page
      .locator('svg')
      .first()
      .screenshot({ path: join(root, file), omitBackground: true });
    console.log(`${file} (${width}×${height})`);
  }
} finally {
  await browser.close();
}
