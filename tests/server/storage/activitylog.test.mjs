// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Everything the server writes to the activity record has words on the screen: a new kind without them would show as
// its code. Read from the sources, as the screen is TypeScript.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const all = (text, pattern) => [...text.matchAll(pattern)].map(match => match[1]);

test('every recorded kind, and every step a sign-in can fail at, has a sentence', () => {
  const recorded = new Set(all(read('server/endpoints/activity.mjs'), /kind: '([a-z_-]+)'/g));
  for (const file of readdirSync(new URL('../../../server/', import.meta.url), { recursive: true }).filter(name =>
    name.endsWith('.mjs'),
  )) {
    const text = read(`server/${file}`);
    for (const kind of all(text, /\bactivity\??\.record\('([a-z_-]+)'/g)) recorded.add(kind);
    if (file === 'access/auth.mjs') for (const kind of all(text, /\bnote\(req, '([a-z_-]+)'/g)) recorded.add(kind);
    if (file === 'access/beneficiaries.mjs') {
      for (const kind of all(text, /\brecord\('([a-z_-]+)'/g)) recorded.add(kind);
    }
  }
  const screen = read('src/components/settings/ActivityLog.tsx');
  const said = new Set(all(screen, /case '([a-z_-]+)':/g));
  assert.ok(recorded.size > 25, 'the kinds were found');
  assert.deepEqual([...recorded].filter(kind => !said.has(kind)).sort(), []);
  // The password is what is left when a step is none of the others.
  const steps = new Set(all(read('server/access/auth.mjs'), /recordFailure\(req, '([a-z]+)'\)/g));
  assert.deepEqual(
    [...steps].filter(step => step !== 'password' && !screen.includes(`e.step === '${step}'`)),
    [],
  );
});
