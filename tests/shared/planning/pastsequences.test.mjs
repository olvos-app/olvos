// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Historical sequences: the plan replayed from each past starting year, with synthetic yearly returns.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pastSequences } from '../../../shared/planning/retirement.mjs';

const plan = {
  age: 60,
  retireAge: 60,
  endAge: 63,
  savings: 100,
  monthly: 0,
  monthlySpend: 35 / 12,
  otherIncome: 0,
  returnPercent: 5,
  inflationPercent: 2,
  withdrawalPercent: 4,
};
const flat = (year, stocks, bonds = 0) => ({ year, stocks, bonds });

test('each start with a whole plan after it is counted once, in order', () => {
  const years = [flat(2000, 0), flat(2001, 0), flat(2002, 0), flat(2003, 0), flat(2004, 0)];
  const result = pastSequences(plan, years);
  // Three years of plan: starts 2000, 2001 and 2002 have three years after them; 2003 and 2004 don't.
  assert.deepEqual(
    result.starts.map(s => s.year),
    [2000, 2001, 2002],
  );
  assert.equal(result.total, 3);
});

test('flat markets: 33 a year from 100 lasts three years; 40 a year runs out in the third', () => {
  const years = [flat(2000, 0), flat(2001, 0), flat(2002, 0)];
  const enough = pastSequences({ ...plan, monthlySpend: 33 / 12 }, years);
  assert.equal(enough.lasted, 1);
  assert.ok(Math.abs(enough.starts[0].end - 1) < 1e-9);
  const short = pastSequences({ ...plan, monthlySpend: 40 / 12 }, years);
  assert.equal(short.lasted, 0);
  assert.equal(short.starts[0].runsOutAge, 62);
});

test('the order of returns matters: a crash first is the worst start', () => {
  // Same returns, other order: falling 40% in the first year leaves less to recover with.
  const years = [flat(1990, 0.3), flat(1991, 0.3), flat(1992, -0.4), flat(1993, 0.3), flat(1994, 0.3)];
  const result = pastSequences({ ...plan, monthlySpend: 20 / 12 }, years);
  assert.equal(result.worst.year, 1992);
  assert.ok(result.starts.find(s => s.year === 1992).end < result.starts.find(s => s.year === 1990).end);
});

test('the mix weighs stocks and bonds, rebalanced each year', () => {
  const years = [flat(2000, 0.1, 0), flat(2001, 0.1, 0), flat(2002, 0.1, 0)];
  const all = pastSequences({ ...plan, monthlySpend: 0 }, years, { stockShare: 1 });
  const half = pastSequences({ ...plan, monthlySpend: 0 }, years, { stockShare: 0.5 });
  assert.ok(Math.abs(all.starts[0].end - 100 * 1.1 ** 3) < 1e-9);
  assert.ok(Math.abs(half.starts[0].end - 100 * 1.05 ** 3) < 1e-9);
});

test('too few years for the plan: no starts, nothing claimed', () => {
  const result = pastSequences({ ...plan, endAge: 90 }, [flat(2000, 0.05)]);
  assert.equal(result.total, 0);
  assert.equal(result.worst, null);
});

test('a plan with no years left replays nothing', () => {
  const result = pastSequences({ ...plan, endAge: plan.age }, [flat(2000, 0.05), flat(2001, 0.05)]);
  assert.equal(result.total, 0);
  assert.equal(result.worst, null);
});

test("the mix's yearly return compounds the years the starts span, and is unknown with none", () => {
  const years = [flat(2000, 0.1, 0), flat(2001, -0.1, 0.1), flat(2002, 0.21, 0)];
  // Three years of plan, one start: all three years count. Half and half: 5%, 0%, 10.5%.
  const half = pastSequences({ ...plan, monthlySpend: 0 }, years, { stockShare: 0.5 });
  assert.ok(Math.abs(half.yearly - ((1.05 * 1 * 1.105) ** (1 / 3) - 1) * 100) < 1e-9);
  assert.equal(pastSequences({ ...plan, endAge: 90 }, years).yearly, null);
});
