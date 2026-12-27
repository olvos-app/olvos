// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Portfolio rule settings travel with the workspace: saved, validated, exported and backed up.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createRules, RULES_KEY } from '../../../server/investments/rules.mjs';
import { fullExport } from '../../../server/storage/export.mjs';
import { RULE_DEFAULTS } from '../../../shared/investments/risk.mjs';
import { withStore } from '../../lib/store.mjs';

test('rules save partially, keep the rest, refuse bad input, and appear in the export and the backup', async () => {
  await withStore(store => {
    const rules = createRules(store);
    assert.deepEqual(rules.get(), RULE_DEFAULTS);
    const saved = rules.save({ concentration: { threshold: 25 }, fees: { enabled: false } });
    assert.deepEqual(saved.concentration, { enabled: true, threshold: 25 });
    assert.deepEqual(saved.fees, { enabled: false, threshold: 0.5 });
    assert.deepEqual(saved.cash, RULE_DEFAULTS.cash);
    assert.throws(
      () => rules.save({ cash: { threshold: 500 } }),
      error => error.status === 400,
    );
    assert.throws(
      () => rules.save(null),
      error => error.status === 400,
    );
    assert.deepEqual(rules.get().concentration, { enabled: true, threshold: 25 }, 'a refused save changes nothing');
    assert.deepEqual(fullExport(store).portfolioRules.concentration, { enabled: true, threshold: 25 });
    assert.ok(store.backup.snapshot(true).cache.some(row => row.id === RULES_KEY));
    store.cache.put(RULES_KEY, { cash: { threshold: 'broken' } });
    assert.deepEqual(rules.get(), RULE_DEFAULTS, 'a corrupt row falls back to the defaults');
  });
});
