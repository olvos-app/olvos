// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Hand-entered values drawn as steps rather than a slope.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { valueSteps } from '../../../shared/accounts/steps.mjs';

test('hand-entered values become steps that hold until the next value, then run on to today', () => {
  assert.deepEqual(
    valueSteps(
      [
        { date: '2026-01-10', value: 100 },
        { date: '2026-03-01', value: 120 },
      ],
      '2026-11-11',
    ),
    [
      { date: '2026-01-10', value: 100 },
      { date: '2026-02-28', value: 100 },
      { date: '2026-03-01', value: 120 },
      { date: '2026-11-11', value: 120 },
    ],
  );
  assert.deepEqual(valueSteps([{ date: '2026-11-11', value: 5 }], '2026-11-11'), [{ date: '2026-11-11', value: 5 }]);
  assert.deepEqual(valueSteps([], '2026-11-11'), []);
});
