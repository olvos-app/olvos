// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// SnapTrade's transactions list: rows saved from its older activities list keep their ids, so nothing is counted
// twice after the switch. Synthetic rows only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { assignIds, transactionRow, transactions } from '../../server/connectors/snaptrade/index.mjs';
import { recordIdentity } from '../../server/storage/history.mjs';

const tx = (over = {}) => ({
  transaction_id: 'tx-1',
  type: 'BUY',
  date: '2024-02-01T15:00:00Z',
  instrument: { kind: 'etf', id: 'sym-a', symbol: 'AAA', raw_symbol: 'AAA' },
  priced_in: { kind: 'cash', code: 'USD' },
  units: '10',
  price: '50',
  amount: '-500',
  fee: '1.5',
  fx_rate: null,
  description: 'Buy AAA',
  ...over,
});
const read = list => list.map(t => ({ row: transactionRow(t, 'USD'), id: t.transaction_id }));
// A row as the older activities reader saved it.
const saved = (externalId, over = {}) => ({
  externalId,
  date: '2024-02-01T15:00:00.000Z',
  kind: 'TradeOpen',
  description: 'Buy AAA',
  amount: '-500.00',
  currency: 'USD',
  positionId: 'sym-a',
  symbol: 'AAA',
  quantity: '10',
  price: '50',
  fees: '1.50',
  ...over,
});

test('a transaction reads as the activity the older list gave', () => {
  assert.deepEqual(transactionRow(tx(), 'USD'), {
    date: '2024-02-01T15:00:00.000Z',
    kind: 'TradeOpen',
    description: 'Buy AAA',
    amount: '-500.00',
    currency: 'USD',
    positionId: 'sym-a',
    symbol: 'AAA',
    quantity: '10',
    price: '50',
    fees: '1.50',
  });
  // A sale's units are negative in this list; the quantity stays a count.
  assert.equal(transactionRow(tx({ type: 'SELL', units: '-4', amount: '220' }), 'USD').quantity, '4');
  // An option trade, in either list's spelling, is not a lot of its underlying.
  const option = transactionRow(
    tx({ type: 'BUY_TO_OPEN', instrument: { kind: 'option', id: 'opt-1', symbol: 'AAA  261218C00050000' } }),
    'USD',
  );
  assert.equal(option.kind, 'Adjustment');
  assert.equal(option.corporateAction.type, 'unknown');
  // Priced in a crypto asset: no currency amount to record.
  assert.equal(transactionRow(tx({ priced_in: { kind: 'crypto', symbol: 'BTC' } }), 'USD'), null);
  // No quote currency given: the account's.
  assert.equal(transactionRow(tx({ priced_in: null }), 'EUR').currency, 'EUR');
});

test('a row saved from the activities list keeps its id; new ones take the transaction id', () => {
  const rows = assignIds(read([tx(), tx({ transaction_id: 'tx-2', date: '2024-03-01T15:00:00Z' })]), [
    saved('snaptrade:act-1'),
  ]);
  assert.deepEqual(
    rows.map(r => r.externalId),
    ['snaptrade:act-1', 'snaptrade:tx:tx-2'],
  );
});

test('two identical saved trades on one day match two new rows, never one twice', () => {
  const rows = assignIds(read([tx(), tx({ transaction_id: 'tx-2' }), tx({ transaction_id: 'tx-3' })]), [
    saved('snaptrade:act-1'),
    saved('snaptrade:act-2'),
  ]);
  assert.deepEqual(
    rows.map(r => r.externalId),
    ['snaptrade:act-1', 'snaptrade:act-2', 'snaptrade:tx:tx-3'],
  );
});

test('a row a day apart between the lists is the same row; different contents are not', () => {
  const rows = assignIds(read([tx({ date: '2024-02-02T01:00:00Z' }), tx({ transaction_id: 'tx-2', amount: '-501' })]), [
    saved('snaptrade:act-1'),
  ]);
  assert.deepEqual(
    rows.map(r => r.externalId),
    ['snaptrade:act-1', 'snaptrade:tx:tx-2'],
  );
});

test('an exact match comes before a match a day apart', () => {
  // The saved row on 1 Feb belongs to the new row on 1 Feb, not to the one on 2 Feb read first.
  const rows = assignIds(read([tx({ transaction_id: 'tx-2', date: '2024-02-02T15:00:00Z' }), tx()]), [
    saved('snaptrade:act-1'),
  ]);
  assert.deepEqual(
    rows.map(r => r.externalId),
    ['snaptrade:tx:tx-2', 'snaptrade:act-1'],
  );
});

test('an option row matches its saved row though the lists file its symbol differently', () => {
  const rows = assignIds(
    read([tx({ type: 'BUY_TO_OPEN', instrument: { kind: 'option', id: 'opt-1', symbol: 'AAA  261218C00050000' } })]),
    [
      saved('snaptrade:act-9', {
        kind: 'Adjustment',
        corporateAction: { type: 'unknown', reason: 'An option transaction is not a share lot of the underlying.' },
      }),
    ],
  );
  assert.equal(rows[0].externalId, 'snaptrade:act-9');
});

test('without a transaction id, a row gets the same id on every read', () => {
  const list = [tx({ transaction_id: null }), tx({ transaction_id: null })];
  const first = assignIds(read(list)).map(r => r.externalId);
  assert.equal(new Set(first).size, 2);
  assert.ok(first.every(id => id.startsWith('snaptrade:tx:h:')));
  assert.deepEqual(
    assignIds(read(list)).map(r => r.externalId),
    first,
  );
});

test('rows saved from the transactions list are not matched by contents again', () => {
  const rows = assignIds(read([tx({ transaction_id: 'tx-9' })]), [saved('snaptrade:tx:tx-1')]);
  assert.equal(rows[0].externalId, 'snaptrade:tx:tx-9');
});

// What the older activities reader saved for seven rows, frozen from its own output (a buy and a sale with fees, a
// dividend, a deposit, an option, shares moved in and a fee), against the same seven from the transactions list.
const legacy = JSON.parse(readFileSync(new URL('./snaptrade.legacy.json', import.meta.url), 'utf8'));
const cash = { kind: 'cash', code: 'USD' };
const aaa = { kind: 'stock', id: 'sym-a', symbol: 'AAA', raw_symbol: 'AAA' };
const current = [
  tx({
    transaction_id: 'TXN-1',
    date: '2024-02-01T14:31:07Z',
    units: '10.000',
    price: '50.2500',
    amount: '-504.00',
    fee: '1.50',
    priced_in: cash,
    instrument: aaa,
  }),
  // A day later in UTC than the older list's trade date.
  tx({
    transaction_id: 'TXN-2',
    type: 'SELL',
    date: '2024-03-05T01:10:00Z',
    units: '-4',
    price: '55',
    amount: '219',
    fee: '1',
    description: 'Sell AAA',
    instrument: aaa,
  }),
  tx({
    transaction_id: 'TXN-3',
    type: 'DIVIDEND',
    date: '2024-03-15T12:00:00Z',
    units: '0',
    price: null,
    amount: '3.2',
    fee: '0',
    description: 'AAA dividend',
    instrument: aaa,
  }),
  tx({
    transaction_id: 'TXN-4',
    type: 'CONTRIBUTION',
    date: '2024-01-10T09:00:00Z',
    units: '0',
    price: null,
    amount: '1000',
    fee: '0',
    description: 'Deposit',
    instrument: null,
  }),
  tx({
    transaction_id: 'TXN-5',
    type: 'BUY_TO_OPEN',
    date: '2024-04-02T15:00:00Z',
    units: '100',
    price: '2.1',
    amount: '-210',
    fee: '0.65',
    description: 'Buy to open AAA call',
    instrument: { kind: 'option', id: 'opt-1', symbol: 'AAA   240621C00060000', underlying: aaa },
  }),
  tx({
    transaction_id: 'TXN-6',
    type: 'EXTERNAL_ASSET_TRANSFER_IN',
    date: '2024-01-20T16:00:00Z',
    units: '5',
    price: null,
    amount: '0',
    fee: '0',
    description: 'Transfer in BBB',
    instrument: { kind: 'stock', id: 'sym-b', symbol: 'BBB', raw_symbol: 'BBB' },
  }),
  tx({
    transaction_id: 'TXN-7',
    type: 'FEE',
    date: '2024-02-28T10:00:00Z',
    units: '0',
    price: null,
    amount: '-2',
    fee: '0',
    description: 'Account fee',
    instrument: null,
  }),
];

test('every row the older reader saved is given back as saved, from the transactions list', () => {
  const rows = assignIds(read(current), legacy);
  assert.equal(rows.unmatched, 0);
  const byId = new Map(legacy.map(r => [r.externalId, r]));
  assert.deepEqual(rows.map(r => r.externalId).sort(), [...byId.keys()].sort());
  // Given back exactly, so the history archive sees the same record and no disagreement.
  for (const r of rows) {
    // As saved, plus the transaction's id it is now known by.
    const { snaptradeTransactionId, ...asSaved } = r;
    assert.deepEqual(asSaved, byId.get(r.externalId));
    assert.match(snaptradeTransactionId, /^TXN-\d$/);
    assert.equal(recordIdentity('activity', r), recordIdentity('activity', byId.get(r.externalId)));
  }
});

test('a saved row in the dates read that nothing matches is counted, so the sync can say so', () => {
  const rows = assignIds(read(current.filter(t => t.transaction_id !== 'TXN-3')), legacy);
  assert.equal(rows.unmatched, 1);
  // Outside the dates read, a saved row is simply older history.
  assert.equal(assignIds(read(current.slice(4, 5)), legacy).unmatched, 0);
});

test('when SnapTrade kept the old id, that row matches by id even if its contents moved', () => {
  const rows = assignIds(
    read([tx({ transaction_id: 'act-4', type: 'CONTRIBUTION', amount: '999', instrument: null })]),
    legacy,
  );
  assert.equal(rows[0].externalId, 'snaptrade:act-4');
  assert.equal(rows[0].amount, '1000.00');
});

test('a row with an unreadable date or an unknown currency is left out rather than failing the read', () => {
  assert.equal(transactionRow(tx({ date: 'not a date' }), 'USD'), null);
  assert.equal(transactionRow(tx({ priced_in: { kind: 'cash', code: 'ZZZ' } }), 'USD'), null);
  assert.equal(transactionRow(tx({ description: '', type: 'FEE', amount: '-1' }), 'USD').description, 'FEE');
});

test('a match is remembered: equal payments keep their pairing when the list comes back in another order', () => {
  const deposit = (id, date = '2024-01-10T09:00:00Z') =>
    tx({
      transaction_id: id,
      type: 'CONTRIBUTION',
      date,
      units: '0',
      price: null,
      amount: '1000',
      fee: '0',
      description: 'Deposit',
      instrument: null,
    });
  const old = legacy.filter(r => r.externalId === 'snaptrade:act-4');
  // First sync: one saved deposit, two equal ones in the list.
  const first = assignIds(read([deposit('A'), deposit('B')]), old);
  assert.deepEqual(first.map(r => r.externalId).sort(), ['snaptrade:act-4', 'snaptrade:tx:B']);
  assert.equal(first.find(r => r.externalId === 'snaptrade:act-4').snaptradeTransactionId, 'A');
  // Second sync, in the other order, with what the first saved: the same two, never a third.
  const second = assignIds(read([deposit('B'), deposit('A')]), first);
  assert.deepEqual(second.map(r => r.externalId).sort(), ['snaptrade:act-4', 'snaptrade:tx:B']);
  // A new equal deposit next day is new, not the saved one.
  const third = assignIds(read([deposit('C', '2024-01-11T09:00:00Z'), deposit('B'), deposit('A')]), second);
  assert.deepEqual(third.map(r => r.externalId).sort(), ['snaptrade:act-4', 'snaptrade:tx:B', 'snaptrade:tx:C']);
});

test('a history longer than one sync can read fills in over several syncs, new arrivals and all', async () => {
  // 6,001 synthetic transactions, one a day back from 2026-12-01, newest first; then two more arrive.
  const day = n => new Date(Date.UTC(2026, 11, 1) - n * 86_400_000).toISOString();
  let list = Array.from({ length: 6001 }, (_, n) =>
    tx({
      transaction_id: `T${n}`,
      type: 'FEE',
      amount: '-1',
      units: '0',
      price: null,
      fee: '0',
      description: `Fee ${n}`,
      instrument: null,
      date: day(n),
    }),
  );
  const call = async (_method, _path, { query }) => {
    const shown = query.endDate ? list.filter(t => t.date.slice(0, 10) <= query.endDate) : list;
    const offset = Number(query.offset);
    return { data: shown.slice(offset, offset + Number(query.limit)), pagination: { offset, total: shown.length } };
  };
  const seen = new Set();
  let previous = null;
  let syncs = 0;
  for (;;) {
    const result = await transactions(call, { credentials: {}, previous }, 'acct', 'USD');
    for (const r of result.read) seen.add(r.id);
    previous = { coverage: { snaptradeBackfill: result.backfill } };
    syncs++;
    if (syncs === 1) {
      assert.equal(result.complete, false);
      // Two arrive before the next sync.
      list = [
        tx({
          transaction_id: 'N2',
          type: 'FEE',
          amount: '-1',
          units: '0',
          price: null,
          fee: '0',
          instrument: null,
          date: day(-2),
        }),
        tx({
          transaction_id: 'N1',
          type: 'FEE',
          amount: '-1',
          units: '0',
          price: null,
          fee: '0',
          instrument: null,
          date: day(-1),
        }),
        ...list,
      ];
    }
    if (result.complete || syncs > 5) break;
  }
  assert.equal(syncs, 2);
  assert.equal(seen.size, 6003);
});

const fakeList = (initial, { failOlder = false } = {}) => {
  const state = { list: initial };
  const call = async (_method, _path, { query }) => {
    if (query.endDate && failOlder) throw new Error('synthetic failure');
    const shown = query.endDate ? state.list.filter(t => t.date.slice(0, 10) <= query.endDate) : state.list;
    const offset = Number(query.offset);
    return { data: shown.slice(offset, offset + Number(query.limit)), pagination: { offset, total: shown.length } };
  };
  return { state, call };
};
// Three rows a day, newest first: the cut between the newest pages and older history falls inside a day.
const busy = count =>
  Array.from({ length: count }, (_, n) =>
    tx({
      transaction_id: `B${n}`,
      type: 'FEE',
      amount: '-1',
      units: '0',
      price: null,
      fee: '0',
      description: `Fee ${n}`,
      instrument: null,
      date: new Date(Date.UTC(2026, 11, 1, 12) - Math.floor(n / 3) * 86_400_000).toISOString(),
    }),
  );

test('with several rows a day, no transaction is read twice in one sync, and every one is read over the syncs', async () => {
  const { call } = fakeList(busy(7000));
  const all = [];
  let previous = null;
  for (let sync = 0; sync < 5; sync++) {
    const result = await transactions(call, { credentials: {}, previous }, 'acct', 'USD');
    const ids = result.read.map(r => r.id);
    assert.equal(ids.length, new Set(ids).size, `sync ${sync + 1} read a transaction twice`);
    all.push(...ids);
    previous = { coverage: { snaptradeBackfill: result.backfill } };
    if (result.complete) break;
  }
  assert.equal(new Set(all).size, 7000);
});

test('rows left out still move older history on, and a failed older read keeps the newest rows', async () => {
  const crypto = busy(4000).map(t => ({ ...t, priced_in: { kind: 'crypto', symbol: 'BTC' } }));
  const { call } = fakeList(crypto);
  const first = await transactions(call, { credentials: {}, previous: null }, 'acct', 'USD');
  assert.equal(first.read.length, 0);
  const second = await transactions(
    call,
    { credentials: {}, previous: { coverage: { snaptradeBackfill: first.backfill } } },
    'acct',
    'USD',
  );
  assert.ok(second.complete || second.backfill.to < first.backfill.to);
  const failing = fakeList(busy(4000), { failOlder: true });
  const kept = await transactions(failing.call, { credentials: {}, previous: null }, 'acct', 'USD');
  assert.equal(kept.read.length, 2000);
  assert.equal(kept.complete, false);
});

test("dates with a time-zone offset are cut on SnapTrade's own day, so a row without an id is read once", async () => {
  // Late evening at -05:00 is the next day in UTC; the rows have no ids.
  const list = busy(4000).map(t => ({
    ...t,
    transaction_id: null,
    date: t.date.replace(/T12:00:00\.000Z$/, 'T21:00:00-05:00'),
  }));
  const { call } = fakeList(list);
  const first = await transactions(call, { credentials: {}, previous: null }, 'acct', 'USD');
  const keys = first.read.map(r => r.row.description);
  assert.equal(keys.length, new Set(keys).size);
});

const DAY_MS = 86_400_000;
/** Fees newest first, `perDay` a day, the newest on day `last` (days after 1 December 2026). */
const fees = (prefix, count, last, perDay = 1) =>
  Array.from({ length: count }, (_, n) =>
    tx({
      transaction_id: `${prefix}${n}`,
      type: 'FEE',
      amount: '-1',
      units: '0',
      price: null,
      fee: '0',
      description: `Fee ${prefix}${n}`,
      instrument: null,
      date: new Date(Date.UTC(2026, 11, 1, 12) + (last - Math.floor(n / perDay)) * DAY_MS).toISOString(),
    }),
  );
/** Syncs the list until it is whole: whether each sync called it complete, the ids read and the progress saved. */
async function untilWhole({ call }, { previous: start, savedActivities, most = 12 }) {
  let previous = start;
  let requests = 0;
  const counted = (...args) => {
    requests++;
    return call(...args);
  };
  const ids = new Set();
  const complete = [];
  for (let sync = 0; sync < most; sync++) {
    requests = 0;
    const result = await transactions(counted, { credentials: {}, previous, savedActivities }, 'acct', 'USD');
    assert.ok(requests <= 5, `sync ${sync + 1} stays within its pages`);
    const read = result.read.map(r => r.id);
    assert.equal(read.length, new Set(read).size, 'nothing is read twice in one sync');
    for (const id of read) ids.add(id);
    complete.push(result.complete);
    previous = { coverage: { snaptradeBackfill: JSON.parse(JSON.stringify(result.backfill)) } };
    if (result.complete) break;
  }
  return { ids, complete, previous };
}

test('more new transactions than one sync reads leave a finished history incomplete until the gap is read', async () => {
  const old = fees('O', 50, 0);
  const list = fakeList(old);
  const { previous } = await untilWhole(list, { previous: null });
  list.state.list = [...fees('N', 6000, 2000, 3), ...old];
  const after = await untilWhole(list, { previous });
  assert.deepEqual(after.complete, [false, true]);
  assert.equal([...after.ids].filter(id => id.startsWith('N')).length, 6000);
});

test('new transactions past the newest pages are read before older history goes on, which is not read again', async () => {
  const old = fees('O', 9000, 0, 3);
  const list = fakeList(old);
  const first = await transactions(list.call, { credentials: {}, previous: null }, 'acct', 'USD');
  assert.equal(first.complete, false);
  const read = new Set(first.read.map(r => r.id));
  list.state.list = [...fees('N', 4000, 1334, 3), ...old];
  const after = await untilWhole(list, { previous: { coverage: { snaptradeBackfill: first.backfill } } });
  for (const id of after.ids) read.add(id);
  assert.equal(read.size, 13_000);
  assert.equal(after.complete.length, 3);
});

test('a gap still open when more arrive than one sync reads takes in the days between', async () => {
  const old = fees('O', 50, 0);
  const list = fakeList(old);
  let { previous } = await untilWhole(list, { previous: null });
  const seen = new Set();
  for (const [prefix, last] of [
    ['A', 2000],
    ['B', 4000],
  ]) {
    list.state.list = [...fees(prefix, 6000, last, 3), ...list.state.list];
    const result = await transactions(list.call, { credentials: {}, previous }, 'acct', 'USD');
    assert.equal(result.complete, false);
    for (const r of result.read) seen.add(r.id);
    previous = { coverage: { snaptradeBackfill: result.backfill } };
  }
  const after = await untilWhole(list, { previous });
  for (const id of after.ids) seen.add(id);
  assert.equal([...seen].filter(id => !id.startsWith('O')).length, 12_000);
});

test('progress saved before gaps were tracked is joined to the saved rows, or read again when none say where it ended', async () => {
  const old = fees('O', 7000, 0);
  const done = { coverage: { snaptradeBackfill: { done: true } } };
  const kept = () => [saved('snaptrade:tx:O0', { date: old[0].date })];
  const joined = await untilWhole(fakeList([...fees('N', 10, 10), ...old]), { previous: done, savedActivities: kept });
  assert.deepEqual(joined.complete, [true], 'a finished history stays finished');
  const cut = await untilWhole(fakeList([...fees('N', 6000, 6000), ...old]), {
    previous: done,
    savedActivities: kept,
  });
  assert.deepEqual(cut.complete, [false, true]);
  assert.equal([...cut.ids].filter(id => id.startsWith('N')).length, 6000);
  const unsaid = await untilWhole(fakeList(old), { previous: done });
  assert.equal(unsaid.complete[0], false);
  assert.equal(unsaid.complete.at(-1), true);
  assert.equal(unsaid.ids.size, 7000);
});

/** The details of one holding, as SnapTrade's holdings answer gives it. */
async function holding(over) {
  const { fetch, fields } = await import('./snaptrade.fixture.mjs');
  const { default: snaptrade } = await import('../../server/connectors/snaptrade/index.mjs');
  const symbol = { symbol: { id: 'sym-a', symbol: 'AAA', description: 'Aaa', currency: { code: 'USD' } } };
  const details = await snaptrade.details({
    credentials: { ...fields, userId: 'u', userSecret: 's' },
    now: () => new Date('2025-02-01T00:00:00Z'),
    previous: null,
    fetch: async (url, options) =>
      new URL(url).pathname.endsWith('/holdings')
        ? new Response(JSON.stringify({ positions: [{ symbol, units: 2, price: 100, ...over }] }))
        : fetch(url, options),
  });
  const { invested, pnl, currency, investedIsValue } = details.positions[0];
  return { figures: [invested, pnl, currency, investedIsValue], warnings: details.warnings.join(' ') };
}

test('a holding without a purchase price has no gain, never a gain of nothing', async () => {
  const none = await holding({ average_purchase_price: null, open_pnl: null });
  assert.deepEqual(none.figures, ['200.00', null, 'USD', true], 'its amount is what it is worth');
  assert.match(none.warnings, /no purchase cost for AAA/);
  // A zero beside a missing cost says no more than the missing cost does.
  assert.deepEqual((await holding({ open_pnl: 0 })).figures, ['200.00', null, 'USD', true]);
  // Its worth less the gain SnapTrade reports is what it cost.
  assert.deepEqual((await holding({ open_pnl: 50 })).figures, ['150.00', '50.00', 'USD', undefined]);
  assert.deepEqual((await holding({ open_pnl: 500 })).figures, ['200.00', null, 'USD', true]);
  assert.deepEqual((await holding({ units: -2, open_pnl: 50 })).figures, [null, null, 'USD', undefined]);
  // Without a price now, what it cost stands and its gain is unknown.
  assert.deepEqual((await holding({ price: null, average_purchase_price: 40 })).figures, [
    '80.00',
    null,
    'USD',
    undefined,
  ]);
});

test('a holding is in the currency SnapTrade prices it in, and in none when it says none', async () => {
  const bought = { average_purchase_price: 40 };
  assert.deepEqual((await holding({ ...bought, currency: { code: 'CAD' } })).figures.slice(0, 3), [
    '80.00',
    '120.00',
    'CAD',
  ]);
  const unsaid = await holding({ ...bought, symbol: { symbol: { id: 'sym-a', symbol: 'AAA' } } });
  assert.deepEqual(unsaid.figures, [null, null, null, undefined]);
  assert.match(unsaid.warnings, /which currency AAA/);
});
