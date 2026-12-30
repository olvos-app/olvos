// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The website's live demo (demo/): its database adapter over the real engine, and the workflow that publishes it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import init from '@sqlite.org/sqlite-wasm';

import { marketFetch } from '../../demo/market.mjs';
import { DatabaseSync, useSqlite } from '../../demo/node/sqlite.mjs';
import { packRates } from '../../demo/rates.mjs';
import { fillsRange, normalizeChart, normalizeSpark } from '../../server/markets/marketformats.mjs';
import { PORTFOLIOS } from '../../shared/app/seed.mjs';
import { addDays, DAY, utcDay } from '../../shared/core/period.mjs';
import { MARKET_GROUPS } from '../../shared/markets/marketoverview.mjs';

test('the demo’s database lets go of every statement, also after a failure', async () => {
  const sqlite = await init();
  let open = 0;
  const { prepare } = sqlite.oo1.DB.prototype;
  sqlite.oo1.DB.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    const finalize = statement.finalize.bind(statement);
    open++;
    statement.finalize = () => {
      open--;
      return finalize();
    };
    return statement;
  };
  useSqlite(sqlite);
  const db = new DatabaseSync();
  db.exec('CREATE TABLE kept (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO kept VALUES(?,?)');
  for (let id = 0; id < 50; id++) assert.equal(insert.run(id, `row ${id}`).changes, 1);
  assert.throws(() => insert.run(1, 'taken'));
  assert.throws(() => insert.run(99, null));
  const one = db.prepare('SELECT name FROM kept WHERE id=?');
  assert.deepEqual({ ...one.get(7) }, { name: 'row 7' });
  assert.equal(one.get(70), undefined);
  assert.equal(db.prepare('SELECT id FROM kept').all().length, 50);
  assert.equal(open, 0);
  db.close();
});

test('only rates the server would convert with are built into the demo', () => {
  const now = new Date('2026-06-30T12:00:00Z');
  const row = (daysAgo, quote = 'USD') => ({
    date: utcDay(new Date(now.getTime() - daysAgo * DAY)),
    base: 'EUR',
    quote,
    rate: 1.1,
  });
  const since = utcDay(new Date(now.getTime() - 300 * DAY));
  const days = (quote, from, count) => Array.from({ length: count }, (_, i) => row(from + i, quote));
  const pack = (latest, rows) => packRates(latest, rows, ['USD', 'GBP'], since, now);
  const today = [row(1), row(1, 'GBP')];
  const year = [...days('USD', 1, 300), ...days('GBP', 1, 300)];

  const packed = pack(today, [...year, row(301)]);
  assert.equal(packed.expires, Date.parse('2026-07-06'));
  assert.equal(packed.days.length, 300);
  assert.equal(packed.days[0], since);
  assert.equal(packed.past.GBP.at(-1), 1.1);
  // A currency no longer published today needs no past.
  assert.equal(
    pack([row(1)], days('USD', 1, 300)).past.GBP.every(rate => rate === null),
    true,
  );

  assert.throws(() => pack([row(8), row(8, 'GBP')], year), /out of date/);
  assert.throws(() => pack(today, days('USD', 1, 300)), /of GBP are incomplete/);
  assert.throws(() => pack(today, [...days('USD', 400, 300), ...days('GBP', 1, 300)]), /of USD are incomplete/);
  assert.throws(() => pack(today, [...days('USD', 20, 281), ...days('GBP', 1, 300)]), /of USD are incomplete/);
  assert.throws(() => pack(today, [...days('USD', 1, 260), ...days('GBP', 1, 300)]), /of USD are incomplete/);
  // Enough days, from the start until now, with three weeks missing between them.
  const gap = [...days('USD', 1, 100), ...days('USD', 121, 180)];
  assert.throws(() => pack(today, [...gap, ...days('GBP', 1, 300)]), /of USD are incomplete/);
  const longer = utcDay(new Date(now.getTime() - 400 * DAY));
  const weekdays = quote => days(quote, 1, 400).filter(each => ![0, 6].includes(new Date(each.date).getUTCDay()));
  packRates(today, [...weekdays('USD'), ...weekdays('GBP')], ['USD', 'GBP'], longer, now);
  assert.throws(() => pack(today, []), /incomplete/);
  assert.throws(() => pack(today, null));
  for (const nothing of [null, []]) assert.throws(() => pack(nothing, year));
});

test('a change to anything the demo is built from tries and publishes the website', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/docs.yml', import.meta.url), 'utf8');
  const paths = /paths: &paths\n((?: +- '.*'\n)+)/.exec(workflow)[1];
  for (const input of [
    '.nvmrc',
    'demo/**',
    'docs/**',
    'index.html',
    'package-lock.json',
    'package.json',
    'playwright.demo.config.ts',
    'postcss.config.js',
    'public/**',
    'server/**',
    'shared/**',
    'src/**',
    'tests/demo/**',
    'vite.config.ts',
  ]) {
    assert.ok(paths.includes(`'${input}'`), input);
  }
});

test('every security in the sample has its logo in the demo', () => {
  for (const { positions, trades } of Object.values(PORTFOLIOS)) {
    for (const [symbol] of [...positions, ...trades]) {
      const file = new URL(`../../demo/logos/${symbol.toLowerCase()}.webp`, import.meta.url);
      assert.ok(existsSync(file), `${symbol}: npm run screenshots -- logos`);
    }
  }
});

test('the demo prices every listing Markets shows, at any time of the week', async () => {
  const held = Object.values(PORTFOLIOS).flatMap(portfolio => portfolio.positions);
  const symbols = [
    ...held.map(([symbol, , kind]) => (kind === 'Crypto' ? `${symbol}-USD` : symbol)),
    ...MARKET_GROUPS.flatMap(group => group.items.map(item => item.symbol)),
  ];
  const ask = async (path, now) =>
    (await marketFetch(`https://query1.finance.yahoo.com/${path}`, { method: 'GET' }, new Date(now))).json();
  // A weekday before the open, one mid-session, a weekend, and just after midnight on New Year's Day.
  for (const now of ['2026-12-30T08:00:00Z', '2026-12-30T16:10:00Z', '2027-01-03T12:00:00Z', '2027-01-01T00:01:00Z']) {
    for (const symbol of symbols) {
      const path = `v7/finance/spark?symbols=${encodeURIComponent(symbol)}&range=1d&interval=15m`;
      const quote = normalizeSpark(await ask(path, now))[symbol];
      assert.ok(quote?.previous > 0 && quote.closes.length > 1, `${symbol} at ${now}`);
      assert.ok(Math.abs(quote.price / quote.previous - 1) < 0.12, `${symbol} moved too far at ${now}`);
      assert.ok(quote.at <= new Date(now).toISOString(), `${symbol} is priced in the future at ${now}`);
    }
    for (const [range, asked, interval] of [
      ['5d', '5d', '30m'],
      ['1m', '1mo', '1d'],
      ['ytd', 'ytd', '1d'],
      ['1y', '1y', '1d'],
      ['5y', '5y', '1wk'],
      ['max', 'max', '1mo'],
    ]) {
      const chart = normalizeChart(await ask(`v8/finance/chart/AAPL?range=${asked}&interval=${interval}`, now), range);
      const dates = chart.points.map(point => point.date);
      assert.deepEqual(dates, [...dates].sort(), `${range} at ${now} is in order`);
      assert.equal(chart.points.at(-1).close, 231.4, `${range} at ${now} ends at the price`);
      assert.ok(range === 'ytd' || fillsRange(range, dates, now.slice(0, 10)), `${range} at ${now} is whole`);
    }
  }
});

test('a demo chart passes through the price the sample bought or sold at', async () => {
  const today = '2026-12-30';
  for (const { positions, trades } of Object.values(PORTFOLIOS)) {
    const deals = [
      ...positions.map(([symbol, , kind, , paid], i) => [
        kind === 'Crypto' ? `${symbol}-USD` : symbol,
        300 - i * 37,
        paid,
      ]),
      ...trades.map(([symbol, , days, quantity, invested, gain]) => [symbol, days, (invested + gain) / quantity]),
    ];
    for (const [listed, days, price] of deals) {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${listed}?range=1y&interval=1d`;
      const answer = await marketFetch(url, {}, new Date(`${today}T22:00:00Z`));
      const { points } = normalizeChart(await answer.json(), '1y');
      const day = addDays(today, -days);
      const { close } = points.findLast(point => point.date <= day);
      assert.ok(Math.abs(close / price - 1) < 0.15, `${listed} closed at ${close}, dealt at ${price}`);
    }
  }
});
