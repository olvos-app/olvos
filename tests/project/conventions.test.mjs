// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The repository follows its own conventions, and the commit-message rule accepts and rejects what it should.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkMessage } from '../../scripts/check-commit-message.mjs';
import { check } from '../../scripts/check-conventions.mjs';

test('the codebase passes the convention check', () => {
  assert.deepEqual(
    check().map(p => `${p.rule.id} ${p.where}`),
    [],
  );
});

test('commit messages follow Conventional Commits', () => {
  for (const ok of [
    'feat(connectors): add Revolut',
    'fix: count card repayments as transfers',
    'docs: explain two-factor reset',
    'feat(api)!: rename settings',
    'Merge branch main',
  ]) {
    assert.equal(checkMessage(ok), null, ok);
  }
  for (const bad of [
    'Add Revolut',
    'feature: add x',
    'feat: Add Revolut',
    'fix: add thing.',
    'fix: fixed the bug',
    `feat: ${'x'.repeat(80)}`,
  ]) {
    assert.ok(checkMessage(bad), bad);
  }
});
