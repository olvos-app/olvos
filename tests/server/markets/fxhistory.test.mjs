// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The rate of a past day: weekends, what is fetched and kept, and never a later day's rate.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createSnapshots } from '../../../server/accounts/snapshots.mjs';
import { buildReport } from '../../../server/cashflow/reports.mjs';
import { createFX, normalizeHistory } from '../../../server/markets/fx.mjs';
import { metrics } from '../../../shared/core/domain.mjs';
import { emptyWorkspace } from '../../fixtures/providers.mjs';
import { withStore } from '../../lib/store.mjs';
import { flush } from '../../lib/until.mjs';

const row = (date, quote, rate) => ({ date, base: 'EUR', quote, rate });
const history = [
  row('2026-01-02', 'USD', 1.25),
  row('2026-03-02', 'USD', 1),
  row('2026-03-06', 'USD', 2),
  row('2026-01-02', 'GBP', 0.5),
];
const now = () => new Date('2026-03-09T12:00:00Z');

async function withFX(run, { fail = false, body = history } = {}) {
  return withStore(async store => {
    const calls = [];
    const fetchImpl = async url => {
      calls.push(String(url));
      if (fail) throw Error('offline');
      const asked = new URL(url).searchParams.get('quotes').split(',');
      return { ok: true, text: async () => JSON.stringify(body.filter(r => asked.includes(r.quote))) };
    };
    await run(createFX(store, { fetchImpl, now }), calls, store);
  });
}

test('a past day has its own rate; weekends use the last one published', () =>
  withFX(async fx => {
    const on = await fx.history(['USD', 'EUR'], '2026-01-01');
    assert.equal(on('2026-03-02').USD, '1');
    assert.equal(on('2026-03-05').USD, '1');
    assert.equal(on('2026-03-07').USD, '2', 'a Saturday');
    assert.equal(on('2025-06-01').USD, '1.25', 'before the first: the earliest known');
    assert.equal(on('2026-03-02').EUR, '1');
  }));

test('EUR alone needs no rates and no network', () =>
  withFX(async (fx, calls) => {
    assert.equal(await fx.history(['EUR'], '2026-01-01'), null);
    assert.equal(calls.length, 0);
  }));

test('strict dated conversion never substitutes a future reference rate', () =>
  withFX(async fx => {
    const on = await fx.history(['USD', 'EUR'], '2026-01-01', { strict: true });
    assert.equal(on('2026-01-01').USD, undefined);
    assert.equal(on('2026-01-03').USD, '1.25');
  }));

test('fetched once, then only what’s new; a new currency fetches its past', () =>
  withFX(async (fx, calls) => {
    await fx.history(['USD'], '2026-01-01');
    await fx.history(['USD'], '2026-02-01');
    assert.equal(calls.length, 1, 'already covered and recently checked');
    await fx.history(['USD', 'GBP'], '2026-01-01');
    assert.equal(calls.length, 2);
    assert.match(calls[1], /quotes=GBP&from=2026-01-01/, 'only the new one');
  }));

test('coverage is kept per currency: a later one is fetched as far back as it is asked for', () =>
  withFX(async (fx, calls, store) => {
    // USD from January; GBP first asked for from March only.
    await fx.history(['USD'], '2026-01-01');
    await fx.history(['GBP'], '2026-03-01');
    assert.match(calls[1], /quotes=GBP&from=2026-03-01/);
    await fx.history(['GBP', 'USD'], '2026-01-01');
    assert.equal(calls.length, 3);
    assert.match(calls[2], /quotes=GBP&from=2026-01-01/);
    await fx.history(['USD'], '2025-06-01');
    assert.match(calls[3], /quotes=USD&from=2025-06-01/);
    assert.deepEqual(
      Object.fromEntries(Object.entries(store.cache.get('fx-history').per).map(([code, range]) => [code, range.from])),
      {
        USD: '2025-06-01',
        GBP: '2026-01-01',
      },
    );
  }));

test('each currency is kept current from its own last day, and an older record is fetched whole once', async () => {
  let time = new Date('2026-03-09T12:00:00Z');
  await withStore(async store => {
    const calls = [];
    const fetchImpl = async url => {
      calls.push(String(url));
      const asked = new URL(url).searchParams.get('quotes').split(',');
      return { ok: true, text: async () => JSON.stringify(history.filter(r => asked.includes(r.quote))) };
    };
    const fx = createFX(store, { fetchImpl, now: () => time });
    // A request answers from the rates kept and renews them behind it: here each renewal is waited for.
    const kept = async (...asked) => {
      const answer = await fx.history(...asked);
      await fx.settled();
      return answer;
    };
    await kept(['USD', 'GBP'], '2026-01-01');
    // Two days on, only USD is asked for: it alone is brought up to date.
    time = new Date('2026-03-11T12:00:00Z');
    await kept(['USD'], '2026-01-01');
    assert.match(calls[1], /quotes=USD&from=2026-03-09&to=2026-03-11/);
    // GBP, asked for soon after, still starts from its own last day: no gap is left behind.
    time = new Date('2026-03-11T13:00:00Z');
    await kept(['GBP'], '2026-01-01');
    assert.match(calls[2], /quotes=GBP&from=2026-03-09&to=2026-03-11/);
    await kept(['GBP', 'USD'], '2026-01-01');
    assert.equal(calls.length, 3, 'both checked within the half day');
    // A record in the older shape, one range for every currency: each is fetched whole again, from its earliest day.
    store.cache.put('fx-history', {
      codes: ['USD', 'GBP'],
      from: '2025-01-01',
      to: '2026-03-11',
      checkedAt: time.toISOString(),
    });
    await kept(['USD'], '2026-02-01');
    assert.match(calls[3], /quotes=USD&from=2025-01-01/);
    assert.deepEqual(Object.keys(store.cache.get('fx-history').per), ['USD']);
    await kept(['GBP'], '2026-02-01');
    assert.match(calls[4], /quotes=GBP&from=2026-02-01/);
  });
});

test('fills asked for at once: one from further back gets its own, and none loses what another recorded', () =>
  withFX(async (fx, calls, store) => {
    const [recent, far] = await Promise.all([fx.history(['USD'], '2026-03-01'), fx.history(['USD'], '2026-01-01')]);
    assert.equal(calls.length, 2, 'the earlier day is not answered by the later one’s fetch');
    assert.equal(far('2026-01-05').USD, '1.25');
    assert.equal(recent('2026-03-03').USD, '1');
    await Promise.all([
      fx.history(['USD'], '2026-01-01'),
      fx.history(['GBP', 'USD'], '2026-01-01'),
      fx.history(['USD'], '2026-01-01'),
    ]);
    assert.deepEqual(
      Object.fromEntries(Object.entries(store.cache.get('fx-history').per).map(([code, range]) => [code, range.from])),
      {
        USD: '2026-01-01',
        GBP: '2026-01-01',
      },
    );
    assert.equal(calls.length, 3, 'only the new currency was fetched');
  }));

test('a new currency that can’t be fetched doesn’t stop the others being kept current', async () => {
  let time = new Date('2026-03-09T12:00:00Z');
  await withStore(async store => {
    const calls = [];
    const fetchImpl = async url => {
      calls.push(String(url));
      const asked = new URL(url).searchParams.get('quotes').split(',');
      if (asked.includes('GBP')) throw Error('offline');
      return { ok: true, text: async () => JSON.stringify(history.filter(r => asked.includes(r.quote))) };
    };
    const fx = createFX(store, { fetchImpl, now: () => time });
    await fx.history(['USD'], '2026-01-01');
    time = new Date('2026-03-11T12:00:00Z');
    await fx.history(['GBP', 'USD'], '2026-01-01');
    assert.match(calls[1], /quotes=GBP&/);
    assert.match(calls[2], /quotes=USD&from=2026-03-09&to=2026-03-11/);
    assert.deepEqual(Object.keys(store.cache.get('fx-history').per), ['USD']);
  });
});

test('one currency in another over time: a point per published day, across the euro', () =>
  withFX(
    async (fx, calls) => {
      // Dollars in euros: the inverse of the rate per euro.
      assert.deepEqual(await fx.series('USD', 'EUR', '2026-01-01'), [
        { date: '2026-01-02', rate: 0.8 },
        { date: '2026-03-02', rate: 1 },
        { date: '2026-03-06', rate: 0.5 },
      ]);
      assert.deepEqual(
        (await fx.series('EUR', 'USD', '2026-03-01')).map(p => p.rate),
        [1, 2],
      );
      // Pounds in dollars: only the days both were published, pounds per euro over dollars per euro turned round.
      assert.deepEqual(await fx.series('GBP', 'USD', '2026-01-01'), [{ date: '2026-01-02', rate: 2.5 }]);
      const asked = calls.length;
      assert.equal(await fx.series('USD', 'USD', '2026-01-01'), null);
      assert.equal(await fx.series('NGN', 'EUR', '2026-01-01'), null);
      assert.equal(await fx.series('USD', 'XXX', '2026-01-01'), null);
      assert.equal(await fx.series('USD', 'EUR', 'last year'), null);
      assert.equal(calls.length, asked);
    },
    { body: [...history] },
  ));

test('a rate series with nothing fetched is empty, never an error', () =>
  withFX(async fx => assert.deepEqual(await fx.series('USD', 'EUR', '2026-01-01'), []), { fail: true }));

test('failing to fetch means no dated rates, never an error', () =>
  withFX(
    async fx => {
      assert.equal(await fx.history(['USD'], '2026-01-01'), null);
    },
    { fail: true },
  ));

test('anything unexpected in a response is rejected', () => {
  assert.throws(() => normalizeHistory([row('2026-01-02', 'XXX', 1)], ['USD']), /Invalid/);
  assert.throws(() => normalizeHistory([row('2026-01-02', 'USD', -1)], ['USD']), /Invalid/);
  assert.throws(() => normalizeHistory([row('2999-01-02', 'USD', 1)], ['USD']), /Invalid/);
  assert.throws(() => normalizeHistory('nope', ['USD']), /Unsupported/);
});

const usd = {
  id: 'u',
  name: 'US',
  institution: 'X',
  kind: 'Cash',
  currency: 'USD',
  amount: '100.00',
  asOf: '2026-03-01',
  fx: '1',
  fxDate: '2026-03-01',
};
const paid = (date, amount) => ({
  id: date,
  accountId: 'u',
  date,
  description: 'SHOP',
  amount,
  kind: 'Expense',
  category: 'Groceries',
});
const today = { EUR: '1', USD: '2' };
const ratesOn = date => (date < '2026-02-01' ? { EUR: '1', USD: '1.25' } : { EUR: '1', USD: '2' });

test('payments use the rate of their day, balances today’s, and today’s fills any gap', () => {
  const w = { accounts: [usd], transactions: [paid('2026-01-10', '100.00'), paid('2026-02-10', '100.00')] };
  const period = { start: '2026-01-01', end: '2026-12-31' };
  assert.equal(metrics(w, period, { currency: 'EUR', rates: today }).spending, 100, 'both at today’s rate');
  const dated = metrics(w, period, { currency: 'EUR', rates: today, ratesOn });
  assert.equal(dated.spending, 130);
  assert.equal(dated.categories[0].value, 130);
  assert.equal(metrics(w, period, { currency: 'EUR', rates: today, ratesOn: () => ({ EUR: '1' }) }).spending, 100);
  assert.equal(buildReport(w.transactions, [usd], { currency: 'EUR', rates: today, ratesOn }).total, 130);
});

test('each month’s net worth uses that month’s rate, so currency moves show as growth', async () => {
  await withStore(store => {
    store.save({ ...emptyWorkspace(), accounts: [usd], transactions: [paid('2026-01-10', '0.01')] });
    const { rows } = createSnapshots(store, () => ({})).months({
      currency: 'EUR',
      rates: today,
      ratesOn,
      today: '2026-02-20',
    });
    assert.deepEqual(
      rows.map(r => r.netWorth),
      [80, 50],
    );
  });
});

test('rates kept back to the day asked for answer at once; a failing service is left alone for a while', async () => {
  let time = new Date('2026-03-09T12:00:00Z');
  await withStore(async store => {
    const calls = [];
    let hold = null;
    let down = false;
    const fetchImpl = async url => {
      calls.push(String(url));
      if (hold) await hold;
      if (down) return { ok: false, text: async () => '' };
      const asked = new URL(url).searchParams.get('quotes').split(',');
      return { ok: true, text: async () => JSON.stringify(history.filter(r => asked.includes(r.quote))) };
    };
    const fx = createFX(store, { fetchImpl, now: () => time });
    assert.ok(await fx.history(['USD'], '2026-01-01'));
    assert.equal(calls.length, 1);
    // A day on, the newer days are due. The service is slow, and the request doesn't wait for it.
    time = new Date('2026-03-10T12:00:00Z');
    let release;
    hold = new Promise(done => (release = done));
    const lookup = await fx.history(['USD'], '2026-01-01');
    assert.equal(calls.length, 2, 'the renewal has begun');
    assert.ok(lookup('2026-01-15').USD, 'and the request already has its answer');
    release();
    hold = null;
    await fx.settled();
    // The service away: asked once, then not again for five minutes, whoever asks.
    time = new Date('2026-03-11T12:00:00Z');
    down = true;
    await fx.history(['USD'], '2026-01-01');
    await fx.settled();
    assert.equal(calls.length, 3);
    time = new Date('2026-03-11T12:03:00Z');
    assert.ok(await fx.history(['USD'], '2026-01-01'), 'kept rates still answer');
    await fx.history(['GBP'], '2026-01-01');
    await fx.settled();
    assert.equal(calls.length, 3, 'nobody asks it meanwhile, not even for a currency never fetched');
    time = new Date('2026-03-11T12:06:00Z');
    down = false;
    assert.ok(await fx.history(['GBP'], '2026-01-01'));
    assert.equal(calls.length, 4, 'and then it is asked again, and waited for');
    // Weeks away: rates kept but long unchecked are not answered from, or every day since would take the last rate
    // kept. The request waits for the days in between.
    await fx.settled();
    const before = calls.length;
    time = new Date('2026-04-02T12:00:00Z');
    let late;
    hold = new Promise(done => (late = done));
    let answered = false;
    const waiting = fx.history(['USD'], '2026-01-01').then(() => (answered = true));
    await flush();
    assert.equal(answered, false, 'it waits for the fetch');
    late();
    hold = null;
    await waiting;
    assert.ok(calls.length > before);
  });
});
