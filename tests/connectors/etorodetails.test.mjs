// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// eToro's positions, closed trades and copied investors: paging, daily budgets, and what stays incomplete.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  avatarOf,
  normalizeBalanceHistory,
  normalizePositions,
  normalizeTrades,
  readEtoroDetails,
} from '../../server/connectors/etoro/details.mjs';
import { retainSourceHistory } from '../../server/sources/sourceread.mjs';
import { pnlFixture, syntheticFetch, tradeFixture } from '../fixtures/providers.mjs';
const credentials = { apiKey: 'synthetic', userKey: 'synthetic' };
test('positions normalize live ID casing, copied holdings and P/L without duplicating position IDs', () => {
  const fixture = pnlFixture();
  fixture.clientPortfolio.positions.push(fixture.clientPortfolio.mirrors[0].positions[0]);
  const d = normalizePositions(fixture);
  assert.equal(d.positions.length, 2);
  assert.equal(d.positions[1].copyName, 'Sample investor');
  assert.equal(d.positions[1].pnl, '20.00');
  assert.equal(d.positions[1].invested, '100.00');
  const camel = pnlFixture();
  camel.clientPortfolio.positions[0].positionId = 1;
  delete camel.clientPortfolio.positions[0].positionID;
  assert.equal(normalizePositions(camel).positions[0].externalId, '1');
  assert.throws(() => normalizePositions({ clientPortfolio: {} }));
});
test('trade history keeps partial closes distinct and balance history excludes unrelated account types', () => {
  const rows = tradeFixture();
  assert.equal(normalizeTrades(rows)[0].pnl, '25.00');
  assert.notEqual(normalizeTrades(rows)[0].externalId, normalizeTrades([{ ...rows[0], units: 1 }])[0].externalId);
  const data = {
    snapshots: [
      {
        date: '2026-01-01',
        accountSnapshots: [
          { accountType: 'Cash', total: 100, currency: 'USD' },
          { accountType: 'Trading', total: 25, currency: 'USD' },
        ],
      },
    ],
  };
  assert.equal(normalizeBalanceHistory(data)[0].accounts[0].total, '25.00');
  assert.throws(() => normalizeTrades([{ ...rows[0], netProfit: NaN }]));
});
test('details fetch names, current copied positions and bounded closed-trade/balance history', async () => {
  const paths = [];
  const data = await readEtoroDetails({
    credentials,
    fetchImpl: async (url, options) => {
      paths.push(url);
      assert.equal(options.method, 'GET');
      return syntheticFetch(url);
    },
    now: () => new Date('2026-10-28T12:00:00Z'),
  });
  assert.equal(data.positions[0].symbol, 'EXMPL');
  assert.equal(data.trades[0].name, 'Example Index Fund');
  assert.equal(data.coverage.closedTradesComplete, true);
  assert.equal(data.coverage.lifetimeComplete, false);
  assert.equal(data.balances.length, 2);
  assert.ok(paths.some(p => p.includes('page=1')));
  assert.ok(data.warnings.some(w => w.includes('Earlier trades require account statements')));
});
test('pagination detects repeated pages and partial history cannot pretend to be complete', async () => {
  const row = tradeFixture()[0];
  const data = await readEtoroDetails({
    credentials,
    fetchImpl: async url =>
      url.includes('/trade/history')
        ? new Response(JSON.stringify(Array.from({ length: 100 }, () => row)))
        : syntheticFetch(url),
  });
  assert.equal(data.trades.length, 1);
  assert.equal(data.coverage.closedTradesComplete, false);
  assert.equal(data.coverage.pages, 2);
});
test('source history retains prior records across refreshes and reports incomplete windows', async () => {
  const old = {
      trades: [{ externalId: 'old', closedAt: '2025-01-01' }],
      balances: [{ date: '2025-01-01' }],
      coverage: { from: '2025-01-01', closedTradesComplete: true },
    },
    fresh = {
      positions: [],
      trades: [{ externalId: 'new', closedAt: '2026-01-01' }],
      balances: [{ date: '2026-01-01' }],
      coverage: { from: '2026-01-01', closedTradesComplete: false },
    };
  const merged = retainSourceHistory(old, fresh);
  assert.equal(merged.trades.length, 2);
  assert.equal(merged.balances.length, 2);
  assert.equal(merged.coverage.from, '2025-01-01');
  assert.equal(merged.coverage.closedTradesComplete, false);
});
test('large histories pause within a request budget and resume from the saved next page', async () => {
  const row = tradeFixture()[0],
    seen = [];
  const fetchImpl = async url => {
    if (!url.includes('/trade/history')) return syntheticFetch(url);
    const page = Number(new URL(url).searchParams.get('page'));
    seen.push(page);
    return new Response(
      JSON.stringify(
        page <= 10 ? Array.from({ length: 100 }, (_, i) => ({ ...row, positionId: page * 1000 + i })) : [],
      ),
    );
  };
  const first = await readEtoroDetails({ credentials, fetchImpl, now: () => new Date('2026-10-28T12:00:00Z') });
  assert.equal(first.trades.length, 1000);
  assert.equal(first.coverage.nextPage, 11);
  assert.equal(first.coverage.closedTradesComplete, false);
  assert.equal(seen.length, 10);
  const next = await readEtoroDetails({
    credentials,
    fetchImpl,
    now: () => new Date('2026-10-28T13:00:00Z'),
    previous: first,
  });
  assert.equal(seen.at(-1), 11);
  assert.equal(next.coverage.closedTradesComplete, true);
  assert.equal(next.coverage.nextPage, null);
});
test('a long history of closed trades goes on the next day too, whichever way eToro lists it, and is then kept up', async () => {
  const [row] = tradeFixture();
  const at = i => new Date(Date.parse('2026-10-28T06:00:00Z') - i * 4 * 3_600_000).toISOString();
  for (const oldestFirst of [false, true]) {
    let list = Array.from({ length: 2000 }, (_, i) => ({ ...row, positionId: i + 1, closeTimestamp: at(i) }));
    let asked = 0;
    const fetchImpl = async url => {
      if (!url.includes('/trade/history')) return syntheticFetch(url);
      asked++;
      const query = new URL(url).searchParams;
      const rows = list
        .filter(t => t.closeTimestamp.slice(0, 10) >= query.get('minDate'))
        .sort((a, b) => a.closeTimestamp.localeCompare(b.closeTimestamp) * (oldestFirst ? 1 : -1));
      const from = (Number(query.get('page')) - 1) * 100;
      return new Response(JSON.stringify(rows.slice(from, from + 100)));
    };
    let previous = null;
    for (const day of ['28', '29', '30', '31']) {
      list = [...list, { ...row, positionId: 5000 + Number(day), closeTimestamp: `2026-10-${day}T09:00:00.000Z` }];
      asked = 0;
      const read = await readEtoroDetails({
        credentials,
        fetchImpl,
        now: () => new Date(`2026-10-${day}T12:00:00Z`),
        previous,
      });
      previous = retainSourceHistory(previous, read);
    }
    assert.equal(previous.coverage.closedTradesComplete, true);
    assert.equal(previous.coverage.windowFrom, '2025-10-29');
    assert.equal(previous.trades.length, 2004);
    assert.equal(asked, 1, 'only the new days are read');
  }
});
test('copied investors get their public profile picture, and a failed read leaves their initials', async () => {
  const asked = [];
  const json = body => new Response(JSON.stringify(body), { status: 200 });
  const pictures = [
    { url: 'https://images.example.com/avatars/35x35/a.png', width: 35, height: 35, type: 'Resized' },
    { url: 'https://images.example.com/avatars/150x150/a.png', width: 150, height: 150, type: 'Resized' },
    { url: 'https://images.example.com/avatars/original/a.png', width: 800, height: 800, type: 'Original' },
  ];
  const data = await readEtoroDetails({
    credentials,
    fetchImpl: async url => {
      if (!url.includes('/user-info/people')) return syntheticFetch(url);
      asked.push(url);
      return json({ users: [{ username: 'sample INVESTOR', avatars: pictures }] });
    },
    now: () => new Date('2026-10-28T12:00:00Z'),
  });
  assert.equal(asked.length, 1);
  assert.ok(asked[0].includes('usernames=Sample%20investor'));
  assert.equal(data.copies[0].avatar, 'https://images.example.com/avatars/150x150/a.png');

  const failed = await readEtoroDetails({
    credentials,
    fetchImpl: async url =>
      url.includes('/user-info/people') ? new Response('', { status: 500 }) : syntheticFetch(url),
    now: () => new Date('2026-10-28T12:00:00Z'),
  });
  assert.equal(failed.copies[0].avatar, undefined);
  assert.ok(failed.warnings.some(w => w.includes('initials')));
  assert.equal(failed.positions.length, data.positions.length);
});
test('one investor eToro has no profile for never costs the others their picture', async () => {
  const picture = [
    { url: 'https://images.example.com/avatars/150x150/a.png', width: 150, height: 150, type: 'Resized' },
  ];
  const asked = [];
  const read = (previous, limited = false) =>
    readEtoroDetails({
      credentials,
      previous,
      fetchImpl: async url => {
        if (url.includes('/real/pnl')) {
          const answer = await (await syntheticFetch(url)).json();
          const [mirror] = answer.clientPortfolio?.mirrors ?? [];
          if (mirror) {
            answer.clientPortfolio.mirrors.push({
              ...mirror,
              mirrorID: 28,
              parentUsername: 'Gone investor',
              positions: [],
            });
          }
          return new Response(JSON.stringify(answer), { status: 200 });
        }
        if (!url.includes('/user-info/people')) return syntheticFetch(url);
        asked.push(url);
        // eToro refuses a whole list for one name it doesn't know.
        if (limited) return new Response('', { status: 429 });
        if (url.includes('Gone')) return new Response('', { status: 404 });
        return new Response(JSON.stringify({ users: [{ username: 'Sample investor', avatars: picture }] }), {
          status: 200,
        });
      },
      now: () => new Date('2026-10-28T12:00:00Z'),
    });
  const data = await read();
  const by = Object.fromEntries(data.copies.map(c => [c.name, c.avatar]));
  assert.equal(by['Sample investor'], picture[0].url);
  assert.equal(by['Gone investor'], undefined);
  assert.equal(asked.length, 3, 'the list, then each alone');
  assert.ok(data.warnings.some(w => w.includes('initials')));
  // Limited: asked no further, and the picture already known stays.
  asked.length = 0;
  const later = await read(data, true);
  assert.equal(asked.length, 1, 'told to wait, nothing more is asked');
  assert.equal(later.copies.find(c => c.name === 'Sample investor').avatar, picture[0].url);
});
test('a long list of investors is asked for within one sync’s budget, and what is left out is said', async () => {
  const read = async answer => {
    let asked = 0;
    const data = await readEtoroDetails({
      credentials,
      fetchImpl: async url => {
        if (url.includes('/real/pnl')) {
          const body = await (await syntheticFetch(url)).json();
          const [mirror] = body.clientPortfolio.mirrors;
          body.clientPortfolio.mirrors = Array.from({ length: 100 }, (_, i) => ({
            ...mirror,
            mirrorID: 100 + i,
            parentUsername: `investor${i}`,
            positions: [],
          }));
          return new Response(JSON.stringify(body), { status: 200 });
        }
        if (!url.includes('/user-info/people')) return syntheticFetch(url);
        asked++;
        return answer(decodeURIComponent(url.split('usernames=')[1]).split(','));
      },
      now: () => new Date('2026-10-28T12:00:00Z'),
    });
    return { asked, data };
  };
  const url = 'https://images.example.com/avatars/150x150/a.png';
  const refusedLists = await read(names =>
    names.length > 1
      ? new Response('', { status: 404 })
      : new Response(JSON.stringify({ users: [{ username: names[0], avatars: [{ url, width: 150 }] }] }), {
          status: 200,
        }),
  );
  assert.ok(refusedLists.asked <= 27, String(refusedLists.asked));
  assert.equal(refusedLists.data.copies.filter(c => c.avatar).length, 25);
  assert.ok(refusedLists.data.warnings.some(w => w.includes('initials')));
  const limited = await read(() => new Response('', { status: 429 }));
  assert.equal(limited.asked, 1);
  assert.equal(limited.data.copies.length, 100, 'the copies themselves are read all the same');
});
test('a profile picture is https only, and never an original upload', () => {
  assert.equal(avatarOf({ avatars: [{ url: 'http://images.example.com/a.png', width: 50 }] }), null);
  assert.equal(avatarOf({ avatars: [{ url: 'https://images.example.com/a.png', width: 800 }] }), null);
  assert.equal(avatarOf({ avatars: 'none' }), null);
  assert.equal(avatarOf(null), null);
});
