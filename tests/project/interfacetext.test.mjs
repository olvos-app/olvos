// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Interface text: the counter that keeps it out of components.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countText, regressions, slack } from '../../scripts/interface-text.mjs';

test('text in code is counted; keys, comparisons, comments and translated text are not', () => {
  assert.equal(countText('<strong>Opening your workspace…</strong>'), 1);
  assert.equal(countText('<input aria-label="Search accounts" />'), 1);
  assert.equal(countText("setError('That did not work.');"), 1);
  assert.equal(countText('            Retry workspace'), 1);
  assert.equal(countText("<strong>{t('shell.openingWorkspace')}</strong>"), 0);
  assert.equal(countText("if (page === 'Cash flow') go('Cash flow');"), 0);
  assert.equal(countText("{ name: 'Cash flow', icon: ArrowLeftRight },"), 0);
  assert.equal(countText('const run = async (change: () => Promise<MarketProvider[]>) => {'), 0);
  assert.equal(countText('// Opening the workspace takes a moment'), 0);
  assert.equal(countText('{/* A note for readers of the code */}'), 0);
  assert.equal(countText('<p>Kept on purpose</p> {/* convention: allow text */}'), 0);
});

test('text built around a value counts too', () => {
  assert.equal(countText('  const name = `Loading ${label}`;'), 1);
  assert.equal(countText('        Page {page + 1} of {pages}'), 1);
  assert.equal(countText('  const key = `market-facts:v2:${listing}`;'), 0);
  assert.equal(countText("        {t('pager.pageOf', { page, pages })}"), 0);
});

test('one word of text counts, a prop or a type does not', () => {
  assert.equal(countText('            Done'), 1);
  assert.equal(countText("    { value: 'all', label: 'Everything' },"), 1);
  assert.equal(countText('            required'), 0);
  assert.equal(
    countText(
      'export function Badge({ ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {',
    ),
    0,
  );
});

test('the ratchet: a file may lose text, never gain it, and new files start at zero', () => {
  assert.deepEqual(regressions({ 'a.tsx': 2, 'b.tsx': 0 }, { 'a.tsx': 3 }), []);
  assert.deepEqual(regressions({ 'a.tsx': 4 }, { 'a.tsx': 3 }), [{ file: 'a.tsx', count: 4, allowed: 3 }]);
  assert.deepEqual(regressions({ 'new.tsx': 1 }, {}), [{ file: 'new.tsx', count: 1, allowed: 0 }]);
  assert.deepEqual(slack({ 'a.tsx': 3 }, { 'a.tsx': 3 }), []);
  assert.deepEqual(slack({ 'a.tsx': 2 }, { 'a.tsx': 3, 'gone.tsx': 1 }), [
    { file: 'a.tsx', count: 2, allowed: 3 },
    { file: 'gone.tsx', count: 0, allowed: 1 },
  ]);
});

test('comparisons in code are not text', () => {
  assert.equal(countText("<span className={`num ${amount > 0 ? 'positive' : amount < 0 ? 'negative' : ''}`}>"), 0);
  assert.equal(countText('<p>Two lines of text</p>'), 1);
});
