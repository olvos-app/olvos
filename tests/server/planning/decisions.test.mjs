// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Decisions: a frozen baseline, options of exact assumptions and their effects, a choice with its reason, a day to
// look again that reaches the inbox; checked, each person's own, never touching records. Synthetic values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asViewer } from '../../../server/access/viewer.mjs';
import { createDecisions, DECISIONS_KEY, validateDecisions } from '../../../server/planning/decisions.mjs';
import { baselineOf, optionEffects } from '../../../shared/planning/decisions.mjs';
import { withStore } from '../../lib/store.mjs';

const today = '2026-10-10';
// 91 days of cash: 1000 today, falling 10 a day.
const forecast = {
  start: 1000,
  points: Array.from({ length: 91 }, (_, i) => ({ date: `d${i}`, balance: 1000 - 10 * i })),
  reserve: 0,
  assumes: { income: 2000, bills: 800, other: 500 },
};
const runway = { monthly: 1500, cash: 900 };

async function setup(fn, cash = { forecast, runway }) {
  return withStore(async store => {
    let calls = 0;
    const decisions = createDecisions(store, {
      cashNow: async () => {
        calls++;
        return cash;
      },
      now: () => new Date('2026-10-10T12:00:00Z'),
    });
    await fn({ store, decisions, calls: () => calls });
  });
}

test('the baseline: cash path, usual month and runway cash, or nothing without a forecast', () => {
  const b = baselineOf({ forecast, runway, today, currency: 'EUR' });
  assert.equal(b.asOf, today);
  assert.equal(b.cash, 1000);
  assert.equal(b.path.length, 91);
  assert.equal(b.income, 2000);
  assert.equal(b.spending, 1500, 'usual spending as the runway measures it');
  assert.equal(b.runwayCash, 900);
  assert.equal(baselineOf({ forecast: null, runway, today, currency: 'EUR' }), null);
  assert.equal(baselineOf({ forecast, runway: null, today, currency: 'EUR' }).spending, 1300);
  // Cash that isn't known: no runway from it, and no day it runs short.
  const lacks = { now: true, later: false, cash: true };
  const part = baselineOf({
    forecast: { ...forecast, lacks, partial: true },
    runway: { ...runway, lacks },
    today,
    currency: 'EUR',
  });
  assert.deepEqual([part.runwayCash, part.partial], [null, true]);
  const loss = { spending: '100000.00' };
  assert.notEqual(optionEffects(b, loss).firstNegative, null);
  assert.deepEqual([optionEffects(part, loss).firstNegative, optionEffects(part, loss).belowReserve], [null, false]);
  assert.equal(optionEffects(part, loss).kept, optionEffects(b, loss).kept, 'what is kept a month is still known');
  // A payment with no exchange rate: neither what is kept nor how long cash lasts.
  const unpaid = { flows: true, spending: true };
  const unpaced = baselineOf({
    forecast: { ...forecast, lacks: unpaid, partial: true },
    runway: { ...runway, lacks: unpaid },
    today,
    currency: 'EUR',
  });
  assert.deepEqual([optionEffects(unpaced).kept, optionEffects(unpaced).runway], [null, null]);
});

test('an option’s effects: monthly changes by the day, one-offs from their day, kept, runway and a year', () => {
  const b = baselineOf({ forecast, runway, today, currency: 'EUR' });
  const same = optionEffects(b, { name: 'As things are' });
  assert.deepEqual(same.path, b.path);
  assert.deepEqual(same.lowest, { date: '2027-01-08', balance: 100 });
  assert.equal(same.firstNegative, null);
  assert.equal(same.kept, 500);
  assert.equal(same.runway, 0.6);
  assert.equal(same.year, 0);

  // Three months off: income down 2000 a month, a trip of 1500 on the 20th, a refund of 200 before today.
  const off = optionEffects(b, {
    income: '-2000',
    spending: '300',
    oneOffs: [
      { date: '2026-10-20', amount: '-1500' },
      { date: '2026-10-01', amount: '200' },
      { date: '2027-06-01', amount: '-100' },
    ],
  });
  const daily = -2300 / 30.44;
  assert.equal(off.path[0], 1200, 'a one-off before the baseline lands on its day');
  assert.equal(off.path[10], Math.round((900 + daily * 10 + 200 - 1500) * 100) / 100);
  assert.equal(off.firstNegative, '2026-10-20');
  assert.equal(off.kept, 500 - 2300);
  assert.equal(off.runway, Math.round((900 / 1800) * 10) / 10);
  assert.equal(off.year, -2300 * 12 + 200 - 1500 - 100);
  // A one-off more than a year out counts in neither.
  assert.equal(optionEffects(b, { oneOffs: [{ date: '2028-01-01', amount: '-5' }] }).year, 0);
  // No runway cash: unknown, never zero.
  assert.equal(optionEffects({ ...b, runwayCash: null }, {}).runway, null);
});

test('create freezes today, save keeps the baseline, rebase freezes again, a chosen option keeps its day', async () => {
  await setup(async ({ decisions, calls }) => {
    const { saved } = await decisions.create({ question: 'Take three months off?', currency: 'EUR', today });
    let [d] = decisions.list().decisions;
    assert.equal(d.id, saved);
    assert.equal(d.baseline.cash, 1000);
    assert.deepEqual(
      d.options.map(o => o.name),
      ['As things are', 'The change'],
    );
    assert.equal(calls(), 1);

    const options = [
      d.options[0],
      { ...d.options[1], income: '-2000', oneOffs: [{ date: '2026-11-01', amount: '-1500' }] },
    ];
    decisions.save({
      id: d.id,
      question: 'Take three months off in spring?',
      options,
      unknowns: ['  whether the bonus comes  ', ''],
      chosen: { option: options[1].id, why: 'Time with family.' },
      reviewOn: '2026-12-01',
    });
    d = decisions.list().decisions[0];
    assert.equal(d.question, 'Take three months off in spring?');
    assert.deepEqual(d.unknowns, ['whether the bonus comes']);
    assert.equal(d.options[1].income, '-2000');
    assert.equal(d.chosen.option, options[1].id);
    const chosenAt = d.chosen.at;
    assert.equal(calls(), 1, 'saving never reads the figures again');

    decisions.save({ ...d, chosen: { option: options[1].id, why: 'Time with family, and rest.' } });
    assert.equal(decisions.list().decisions[0].chosen.at, chosenAt, 'the same choice keeps its day');

    // Asked for in another currency (what the page shows): the options' amounts stay what they were typed as.
    await decisions.rebase({ id: d.id, today: '2026-10-12', currency: 'USD' });
    d = decisions.list().decisions[0];
    assert.equal(d.baseline.asOf, '2026-10-12');
    assert.equal(d.baseline.currency, 'EUR');
    assert.equal(d.options[1].income, '-2000', 'options are kept');
    assert.equal(calls(), 2);
  });
});

test('what is refused: wrong amounts, too few options, a choice that isn’t an option, no figures to weigh', async () => {
  await setup(async ({ decisions }) => {
    await assert.rejects(decisions.create({ question: '', currency: 'EUR', today }), /question/);
    await assert.rejects(decisions.create({ question: 'Q', currency: 'eur', today }), /currency/);
    const { saved } = await decisions.create({ question: 'Move?', currency: 'EUR', today });
    const d = decisions.list().decisions[0];
    const save = patch => () => decisions.save({ ...d, ...patch });
    assert.throws(save({ options: [d.options[0]] }), /two to 4 options/);
    assert.throws(save({ options: [d.options[0], { ...d.options[1], income: '1,000' }] }), /monthly income/);
    assert.throws(
      save({ options: [d.options[0], { ...d.options[1], spending: '1234567890123' }] }),
      /monthly spending/,
    );
    assert.throws(
      save({ options: [d.options[0], { ...d.options[1], oneOffs: [{ date: '2026-13-01', amount: '-5' }] }] }),
      /date/,
    );
    assert.throws(save({ chosen: { option: 'not-one' } }), /Choose one of the options/);
    assert.throws(save({ reviewOn: 'soon' }), /day to look/);
    assert.throws(save({ options: [d.options[0], { ...d.options[1], id: d.options[0].id }] }), /Invalid option/);
    assert.throws(() => decisions.reviewed({ id: d.id, today: '2027-01-01' }), /day/);
    assert.throws(() => decisions.save({ ...d, id: 'gone' }), /gone/);
    assert.equal(decisions.list().decisions[0].id, saved);
  });
  await setup(
    async ({ decisions }) => {
      await assert.rejects(decisions.create({ question: 'Q', currency: 'EUR', today }), /cash and some history/);
    },
    { forecast: null, runway: null },
  );
});

test('a day to look again: due once, set aside when looked at, due again for a new day', async () => {
  await setup(async ({ store, decisions }) => {
    await decisions.create({ question: 'Repay faster?', currency: 'EUR', today });
    const d = decisions.list().decisions[0];
    decisions.save({ ...d, reviewOn: '2026-11-01' });
    assert.deepEqual(decisions.due('2026-10-31'), []);
    assert.equal(decisions.due('2026-11-01').length, 1);
    // Looked at on the 2nd of November, by a clock that is then.
    createDecisions(store, {
      cashNow: async () => ({ forecast, runway }),
      now: () => new Date('2026-11-02T08:00:00Z'),
    }).reviewed({
      id: d.id,
      today: '2026-11-02',
    });
    assert.deepEqual(decisions.due('2026-11-05'), []);
    decisions.save({ ...decisions.list().decisions[0], reviewOn: '2026-12-01' });
    assert.equal(decisions.due('2026-12-01').length, 1);
  });
});

test('each person keeps their own; a stored list is checked as a backup is', async () => {
  await setup(async ({ store, decisions }) => {
    await decisions.create({ question: 'Mine', currency: 'EUR', today });
    await asViewer({ id: 'sam', role: 'member', mode: 'me' }, async () => {
      assert.deepEqual(decisions.list().decisions, []);
      await decisions.create({ question: 'Sam’s', currency: 'EUR', today });
      assert.deepEqual(
        decisions.list().decisions.map(d => d.question),
        ['Sam’s'],
      );
    });
    assert.deepEqual(
      decisions.list().decisions.map(d => d.question),
      ['Mine'],
    );
    const stored = store.cache.get(DECISIONS_KEY);
    assert.equal(validateDecisions(stored), stored);
    assert.throws(() => validateDecisions([{ ...stored[0], baseline: { ...stored[0].baseline, path: ['x'] } }]));
    assert.throws(() => validateDecisions([{ ...stored[0], options: [stored[0].options[0]] }]));
    assert.throws(() => validateDecisions('nope'));
    // Restored as saving leaves it, or refused: parts missing, extra or doubled.
    const { unknowns, ...noUnknowns } = stored[0];
    assert.ok(Array.isArray(unknowns));
    assert.throws(() => validateDecisions([noUnknowns]));
    assert.throws(() =>
      validateDecisions([{ ...stored[0], options: stored[0].options.map(({ oneOffs: _, ...o }) => o) }]),
    );
    assert.throws(() => validateDecisions([stored[0], stored[0]]));
    assert.throws(() =>
      validateDecisions([
        { ...stored[0], options: [stored[0].options[0], { ...stored[0].options[1], id: stored[0].options[0].id }] },
      ]),
    );
  });
});
