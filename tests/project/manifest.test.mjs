// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The installable app: every icon the manifest names exists at the size it claims, and a maskable one is there.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8'));
/** Width and height from a PNG's header. */
const pngSize = file => {
  const bytes = readFileSync(file);
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG', `${file} is a PNG`);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
};

test('every manifest icon exists at the size it claims; there is a maskable icon and an iOS one', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  for (const icon of manifest.icons) {
    const file = new URL(`../../public${icon.src}`, import.meta.url);
    assert.ok(existsSync(file), `${icon.src} exists`);
    if (icon.type === 'image/png') assert.equal(pngSize(file), icon.sizes, `${icon.src} is ${icon.sizes}`);
  }
  assert.ok(manifest.icons.some(icon => icon.purpose === 'maskable' && icon.sizes === '512x512'));
  assert.ok(manifest.icons.some(icon => icon.sizes === '192x192'));
  assert.equal(pngSize(new URL('../../public/apple-touch-icon.png', import.meta.url)), '180x180');
  for (const shortcut of manifest.shortcuts) {
    assert.match(shortcut.url, /^\/#\//, `${shortcut.name} stays inside the app`);
  }
});
