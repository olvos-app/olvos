// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The date a tracked goal is given (src/lib/goalDate.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goalDate } from '../../src/lib/goalDate.mjs';

/** Runs with the device's clock in a time zone, and puts the zone back. */
function inZone(zone, run) {
  const kept = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (kept === undefined) delete process.env.TZ;
    else process.env.TZ = kept;
  }
}

test('on the evening of 31 December west of UTC a goal stays on that day', () => {
  inZone('America/New_York', () => {
    // 20:00 on 31 December in New York, already 1 January in UTC.
    assert.equal(goalDate(5, new Date('2027-01-01T01:00:00Z')), '2031-12-31');
  });
});

test('early on 1 January east of UTC a goal is dated from the new year', () => {
  inZone('Asia/Tokyo', () => {
    assert.equal(goalDate(1, new Date('2026-12-31T16:00:00Z')), '2028-01-01');
  });
});

test('a goal set on 29 February is due on a day that exists', () => {
  inZone('UTC', () => {
    const leapDay = new Date('2028-02-29T12:00:00Z');
    assert.equal(goalDate(1, leapDay), '2029-02-28');
    assert.equal(goalDate(4, leapDay), '2032-02-29');
  });
});

test('part years are rounded to whole ones', () => {
  inZone('UTC', () => {
    assert.equal(goalDate(2.6, new Date('2026-10-15T12:00:00Z')), '2029-10-15');
  });
});
