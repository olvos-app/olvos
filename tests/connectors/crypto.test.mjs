// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exchanges and wallets: coin names, merged balances, market values, and unpriced tokens left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { connectors } from '../../server/connectors/index.mjs';
import { krakenAsset, ledgerActivities } from '../../server/connectors/kraken/index.mjs';
import { memo } from '../../server/connectors/lib/memo.mjs';
import { walletId } from '../../server/connectors/lib/wallets.mjs';
import { validateRecord } from '../../server/storage/history.mjs';
import { taxReport } from '../../shared/investments/tax.mjs';

const now = () => new Date('2026-10-28T12:00:00Z');
async function total(id) {
  const fixture = await import(`./${id}.fixture.mjs`);
  const c = connectors.get(id);
  const ctx = { credentials: c.validate(fixture.fields), fetch: fixture.fetch, now };
  return { snapshot: await c.read(ctx), details: await c.details(ctx) };
}

test('exchange balances are valued in USD from market prices, merged by asset', async () => {
  const expected = {
    binance: '42100.00',
    coinbase: '15050.00',
    kraken: '22850.00',
    okx: '15300.00',
    bybit: '7500.00',
    bitget: '3020.00',
    kucoin: '9000.00',
    gate: '7500.00',
    bitstamp: '24150.00',
    cryptocom: '690.00',
  };
  for (const [id, amount] of Object.entries(expected)) {
    const { snapshot, details } = await total(id);
    assert.equal(snapshot.accounts[0].amount, amount, id);
    assert.equal(snapshot.accounts[0].kind, 'Crypto', id);
    assert.equal(
      details.positions.reduce((s, p) => s + Number(p.invested), 0).toFixed(2),
      amount,
      `${id} positions add up to the total`,
    );
    assert.ok(
      details.positions.every(p => p.pnl === null),
      `${id}: gains are unknown, not zero`,
    );
  }
});

test('Binance merges Simple Earn (LD…) and funding balances into the underlying asset', async () => {
  const { details } = await total('binance');
  assert.deepEqual(
    details.positions.map(p => [p.symbol, p.quantity]),
    [
      ['BTC', '0.6'],
      ['ETH', '2'],
      ['USDT', '100'],
    ],
  );
});

test('Kraken asset codes map to common symbols', () => {
  assert.equal(krakenAsset('XXBT'), 'BTC');
  assert.equal(krakenAsset('XETH'), 'ETH');
  assert.equal(krakenAsset('ETH.S'), 'ETH');
  assert.equal(krakenAsset('ZUSD'), 'USD');
  assert.equal(krakenAsset('SOL'), 'SOL');
  assert.equal(krakenAsset('XXDG'), 'DOGE');
  assert.equal(krakenAsset('DOT28.S'), 'DOT');
  for (const own of ['XTZ', 'ZETA', 'ZORA', 'ZEUS', 'XION', 'C98', '1INCH']) assert.equal(krakenAsset(own), own);
});

test('Kraken: a coin saved under its former short name keeps it, so its history stays one', async () => {
  const kraken = url =>
    url.pathname.endsWith('/Ticker')
      ? { error: [], result: { ZETAUSD: { c: ['2', '1'] } } }
      : url.pathname.endsWith('/Ledgers')
        ? {
            error: [],
            result: { ledger: { L9: { time: 1761800000, type: 'deposit', asset: 'ZETA', amount: '5', balance: '5' } } },
          }
        : { error: [], result: { ZETA: { balance: '5' } } };
  const fresh = await sync('kraken', kraken, '2026-10-28T12:00:00Z');
  assert.deepEqual([fresh.positions[0].externalId, fresh.activities[0].symbol], ['ZETA', 'ZETA']);
  const saved = { positions: [{ symbol: 'ETA' }], activities: [{ externalId: 'kraken:L1', symbol: 'ETA' }] };
  const kept = await sync('kraken', kraken, '2026-10-28T12:00:00Z', saved);
  assert.deepEqual([kept.positions[0].externalId, kept.activities[0].symbol], ['ETA', 'ETA']);
  assert.equal(kept.positions[0].invested, '10.00');
});

test('a token named after a coin that is held takes nothing from its value', async () => {
  const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const { fields, fetch: real } = await import('./evm.fixture.mjs');
  const evm = connectors.get('evm');
  const fetch = async (url, options) => {
    const answer = await real(url, options);
    return new URL(url).searchParams.get('action') === 'tokentx'
      ? new Response((await answer.text()).replace('FREE', 'USDC'))
      : answer;
  };
  const ctx = { credentials: evm.validate(fields), fetch, now, rateLimitMs: 0 };
  const { accounts, warnings } = await evm.read(ctx);
  assert.equal(accounts[0].amount, '7750.00', `the real token (${usdc}) still counts`);
  assert.ok(warnings.some(w => w.includes('another token called USDC')));
});

/** An EVM wallet of several addresses: `transfers` lists each one's token contracts, newest first; every balance is 10. */
async function evmWallet(addresses, transfers) {
  const { fields } = await import('./evm.fixture.mjs');
  const evm = connectors.get('evm');
  const fetch = async url => {
    const u = new URL(url);
    const p = Object.fromEntries(u.searchParams);
    const contracts = p.contract_addresses?.split(',') ?? [];
    const result =
      p.action === 'tokentx'
        ? transfers[p.address].map(([contractAddress, timeStamp]) => ({
            contractAddress,
            timeStamp,
            tokenSymbol: contractAddress.slice(-6),
            tokenDecimal: '0',
          }))
        : p.action === 'tokenbalance'
          ? '10'
          : '0';
    const body = u.pathname.endsWith('/simple/price')
      ? { ethereum: { usd: 3000 } }
      : u.hostname === 'api.etherscan.io'
        ? { status: '1', result }
        : Object.fromEntries(contracts.map(c => [c, { usd: 1 }]));
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  const credentials = evm.validate({ ...fields, addresses: addresses.join('\n'), chains: 'ethereum' });
  const ctx = { credentials, fetch, now, rateLimitMs: 0 };
  const snapshot = await evm.read(ctx);
  const details = await evm.details(ctx);
  const held = details.positions.map(p => [p.symbol, p.quantity]).sort();
  return { amount: snapshot.accounts[0].amount, held, warnings: snapshot.warnings };
}
const ONE = `0x${'1'.repeat(40)}`;
const TWO = `0x${'2'.repeat(40)}`;
const contract = n => `0x${String(n).padStart(40, '0')}`;

test('EVM: a token found through one address is counted at every address, whatever their order', async () => {
  const transfers = { [ONE]: [], [TWO]: [[contract(7), '100']] };
  const [a, b] = [await evmWallet([ONE, TWO], transfers), await evmWallet([TWO, ONE], transfers)];
  assert.deepEqual([a.amount, a.held], ['20.00', [['000007', '20']]]);
  assert.deepEqual(b, a);
});

test('EVM: past the token limit the latest used of all addresses count, and what is not looked at is said once', async () => {
  const older = Array.from({ length: 30 }, (_, i) => [contract(100 + i), String(1000 + i)]);
  const newer = Array.from({ length: 30 }, (_, i) => [contract(200 + i), String(2000 + i)]);
  const transfers = { [ONE]: older, [TWO]: newer };
  const [a, b] = [await evmWallet([ONE, TWO], transfers), await evmWallet([TWO, ONE], transfers)];
  assert.deepEqual(b, a);
  assert.equal(a.held.filter(([symbol]) => symbol.startsWith('0002')).length, 30);
  assert.equal(a.warnings.filter(w => /most recently used tokens/.test(w)).length, 1);
  const long = await evmWallet([ONE], { [ONE]: Array.from({ length: 1000 }, () => [contract(7), '100']) });
  assert.ok(long.warnings.some(w => /latest 1,000 transfers/.test(w)));
});

test('a trade’s legs keep a dollar price only for the coin the pair prices, so tax sees no invented gain', async () => {
  for (const id of ['bybit', 'okx']) {
    const { details } = await total(id);
    const usdt = details.activities.find(a => a.symbol === 'USDT' && a.kind === 'TradeClose');
    const btc = details.activities.find(a => a.symbol === 'BTC' && a.kind === 'TradeOpen');
    assert.deepEqual([usdt.price, btc.price, btc.fees], [undefined, '60000', undefined], id);
    // The same USDT came from an earlier sale, the connector's own legs the other way round.
    const earlier = [
      { ...usdt, externalId: 'p1', kind: 'TradeOpen', date: '2026-02-01T10:00:00Z' },
      { ...btc, externalId: 'p2', kind: 'TradeClose', date: '2026-02-01T10:00:00Z', price: '50000' },
    ];
    const account = { id: 'x', name: id, currency: 'USD', kind: 'Crypto' };
    const coverage = { activityFrom: '2000-01-01', activityTo: '2099-01-01' };
    const report = taxReport([{ account, activities: [...earlier, usdt, btc], coverage }], {
      year: 2026,
      currency: 'USD',
      now: '2026-12-31',
    });
    // USDT has no dollar price here: no disposal is made up, and the totals say they are incomplete.
    assert.deepEqual(
      report.disposals.filter(d => d.symbol === 'USDT'),
      [],
      id,
    );
    assert.ok(
      report.unknowns.some(u => u.symbol === 'USDT' && u.reason === 'unknown price'),
      id,
    );
    assert.deepEqual([report.accounts[0].summary.net, report.total.net, report.total.known.net], [null, null, '0.00']);
  }
});

test('wallets: balances from public addresses, unpriced (spam) tokens left out', async () => {
  const fast = id => ({ ...(id === 'evm' ? { rateLimitMs: 0 } : {}) });
  const expected = { bitcoin: '75000.00', evm: '7750.00', solana: '415.00' };
  for (const [id, amount] of Object.entries(expected)) {
    const fixture = await import(`./${id}.fixture.mjs`);
    const c = connectors.get(id);
    const snapshot = await c.read({ credentials: c.validate(fixture.fields), fetch: fixture.fetch, now, ...fast(id) });
    assert.equal(snapshot.accounts[0].amount, amount, id);
    assert.ok(
      !JSON.stringify(snapshot).includes('0x1111111111111111111111111111111111111111'),
      'addresses are not exposed',
    );
  }
  const evm = connectors.get('evm');
  assert.throws(
    () => evm.validate({ addresses: '0x123', apiKey: 'SYNTHETICETHERSCANKEY12345' }),
    /not a valid EVM address/,
  );
  assert.throws(
    () =>
      evm.validate({
        addresses: '0x1111111111111111111111111111111111111111',
        apiKey: 'SYNTHETICETHERSCANKEY12345',
        chains: 'dogechain',
      }),
    /Unknown network/,
  );
});

test('Kraken: the ledger becomes trades, transfers, rewards and cash movements with the USD balance after each', async () => {
  const { details } = await total('kraken');
  assert.deepEqual(
    details.activities.map(a => `${a.kind} ${a.symbol ?? 'USD'} ${a.quantity ?? ''} ${a.amount}`.replace(/\s+/g, ' ')),
    ['TradeOpen ETH 0.01 0.00', 'TradeOpen BTC 0.2 -12012.00', 'Transfer BTC 0.1 0.00', 'Deposit USD 12200.00'],
  );
  const buy = details.activities.find(a => a.symbol === 'BTC' && a.kind === 'TradeOpen');
  assert.equal(buy.fees, '12.00');
  assert.equal(buy.balance, '188.00', 'the USD balance after the trade, from the cash leg');
  assert.equal(details.activities.find(a => a.kind === 'Deposit').balance, '12200.00');
  assert.equal(details.coverage.activityFrom, '2025-10-26');
  assert.equal(details.coverage.historyComplete, true);
  assert.equal(details.balances[0].accounts[0].cash, '200.00');
});

test('Coinbase: each wallet’s transactions become activities; the USD wallet carries the cash, pending rows are skipped', async () => {
  const { details } = await total('coinbase');
  assert.deepEqual(
    details.activities.map(a => `${a.kind} ${a.symbol ?? 'USD'} ${a.quantity ?? ''} ${a.amount}`.replace(/\s+/g, ' ')),
    [
      'TradeOpen BTC 0.2 0.00',
      'TradeOpen USD -12012.00',
      'Deposit USD 12012.00',
      'Transfer BTC 0.05 0.00',
      'TradeClose USDC 6000 0.00',
    ],
  );
  const buy = details.activities.find(a => a.symbol === 'BTC' && a.kind === 'TradeOpen');
  assert.equal(buy.price, '60000');
  assert.equal(buy.fees, '12.00');
  const paid = details.activities.find(a => a.symbol === 'USDC');
  assert.deepEqual([paid.price, paid.fees], [undefined, undefined], 'the pair’s price isn’t the USDC’s');
  assert.equal(details.coverage.activityFrom, '2025-01-04');
  assert.equal(details.balances[0].accounts[0].cash, '0.00');
});

test('Binance: deposits, withdrawals, distributions and held-asset trades reach the ledger, with the window never declared complete', async () => {
  const { details } = await total('binance');
  assert.deepEqual(
    details.activities.map(a => `${a.kind} ${a.symbol} ${a.quantity}`),
    ['Transfer BTC -0.1005', 'TradeOpen ETH 0.01', 'Transfer BTC 0.5', 'TradeOpen ETH 2', 'TradeClose USDT 5000'],
  );
  const buy = details.activities.find(a => a.symbol === 'ETH' && a.quantity === '2');
  assert.equal(buy.price, '2500');
  assert.equal(buy.fees, '5');
  assert.equal(
    details.coverage.activityFrom,
    undefined,
    'assets sold out entirely are unreachable, so the window stays undeclared',
  );
  assert.ok(details.warnings.some(w => /not rebuilt/.test(w)));
});

test('Bybit: the transaction log becomes per-currency quantity moves, with trades, transfers and airdrops', async () => {
  const { details } = await total('bybit');
  assert.deepEqual(
    details.activities.map(a => `${a.kind} ${a.symbol} ${a.quantity}`),
    [
      'TradeOpen SOL 1',
      'TradeOpen BTC 0.1',
      'TradeClose USDT 6000',
      'Transfer USDT 6000',
      'Transfer undefined undefined',
    ],
  );
  const buy = details.activities.find(a => a.symbol === 'BTC');
  assert.equal(buy.price, '60000');
  assert.equal(buy.fees, undefined, 'a fee paid in the coin is no dollar amount');
  assert.ok(details.coverage.activityFrom < '2026-05-01', 'about six months of windows were read in one sync');
  assert.equal(details.coverage.historyComplete, false);
  assert.ok(details.coverage.ledgerOldest > 0);
});

test('KuCoin: the ledger becomes trades, transfers and rewards; a month of 24-hour windows a sync', async () => {
  const { details } = await total('kucoin');
  assert.deepEqual(
    details.activities.map(a => `${a.kind} ${a.symbol} ${a.quantity}`),
    [
      'TradeOpen KCS 0.5',
      'TradeOpen BTC 0.05',
      'TradeClose USDT 3000',
      'Transfer USDT 3003',
      'Deposit undefined undefined',
    ],
  );
  assert.equal(details.coverage.activityFrom, '2026-09-28');
  assert.equal(details.coverage.historyComplete, false);
});

test('OKX: three months of bills become trades and transfers; unknown bill types stay unknown', async () => {
  const { details } = await total('okx');
  assert.deepEqual(
    details.activities.map(a => `${a.kind} ${a.symbol} ${a.quantity ?? ''}`.trim()),
    ['Adjustment USDT', 'TradeOpen BTC 0.2', 'TradeClose USDT 12000', 'Transfer USDT 12300', 'Transfer undefined'],
  );
  const buy = details.activities.find(a => a.symbol === 'BTC');
  assert.equal(buy.price, '60000');
  assert.equal(buy.fees, undefined, 'a fee paid in the coin is no dollar amount');
  assert.equal(details.coverage.activityFrom, '2026-07-30', 'complete from three months before the sync');
});

/** One sync of an exchange at a moment, after an earlier one, against a made-up provider. */
async function sync(id, provider, at, previous) {
  const { fields } = await import(`./${id}.fixture.mjs`);
  const c = connectors.get(id);
  const fetch = async (url, init) =>
    new Response(JSON.stringify(provider(new URL(url), init)), { headers: { 'content-type': 'application/json' } });
  return c.details({ credentials: c.validate(fields), fetch, now: () => new Date(at), previous });
}

test('KuCoin: days missed by a failed sync are read by the next one, and a longer gap is never called complete', async () => {
  const deposit = Date.parse('2026-10-05T10:00:00Z');
  const kucoin = down => url => {
    if (url.pathname.endsWith('/ledgers')) {
      if (down) throw Error('down');
      const inside =
        Number(url.searchParams.get('startAt')) <= deposit && deposit <= Number(url.searchParams.get('endAt'));
      const item = {
        id: 'd1',
        currency: 'USDT',
        amount: '500',
        fee: '0',
        balance: '500',
        accountType: 'MAIN',
        bizType: 'Deposit',
        direction: 'in',
        createdAt: deposit,
      };
      return { code: '200000', data: { totalPage: 1, items: inside ? [item] : [] } };
    }
    if (url.pathname.endsWith('allTickers')) {
      return { code: '200000', data: { ticker: [{ symbol: 'BTC-USDT', last: '60000' }] } };
    }
    return { code: '200000', data: [{ currency: 'BTC', type: 'main', balance: '0.1' }] };
  };
  const first = await sync('kucoin', kucoin(false), '2026-10-01T12:00:00Z');
  assert.equal(first.coverage.activityTo, '2026-10-01');
  const failed = await sync('kucoin', kucoin(true), '2026-10-10T12:00:00Z', first);
  assert.equal(failed.coverage.activityTo, '2026-10-01', 'nothing after the last whole read is vouched for');
  const next = await sync('kucoin', kucoin(false), '2026-10-11T12:00:00Z', failed);
  assert.deepEqual([next.activities.length, next.coverage.activityTo], [1, '2026-10-11']);
  // Two months away: one sync reads a month of days, so the record starts over from there and the rest follows.
  const away = await sync('kucoin', kucoin(false), '2026-12-20T12:00:00Z', next);
  assert.ok(away.coverage.activityFrom > '2026-11-01', away.coverage.activityFrom);
  assert.equal(away.coverage.historyComplete, false);
  const caught = await sync('kucoin', kucoin(false), '2026-12-21T12:00:00Z', away);
  assert.ok(caught.coverage.activityFrom < away.coverage.activityFrom, 'older days are read next');
});

test('Bybit: a week with more entries than one read holds is read in shorter spans, and only what was read is vouched for', async () => {
  const from = Date.parse('2026-05-04T00:00:00Z');
  // 12,000 entries in three days of one older week, in no particular order.
  const log = Array.from({ length: 12_000 }, (_, i) => ({
    id: `b${i}`,
    type: 'TRANSFER_IN',
    currency: 'USDT',
    qty: '1',
    transactionTime: String(from + ((i * 7919) % 12_000) * 21_600),
  }));
  const bybit = url => {
    const q = url.searchParams;
    if (url.pathname.endsWith('/transaction-log')) {
      const [start, end] = [Number(q.get('startTime')), Number(q.get('endTime'))];
      const rows = log.filter(r => Number(r.transactionTime) >= start && Number(r.transactionTime) <= end);
      const at = Number(q.get('cursor') ?? 0);
      const next = at + 50 < rows.length ? String(at + 50) : '';
      return { retCode: 0, result: { list: rows.slice(at, at + 50), nextPageCursor: next } };
    }
    if (url.pathname.endsWith('/tickers')) {
      return { retCode: 0, result: { list: [{ symbol: 'BTCUSDT', lastPrice: '60000' }] } };
    }
    return { retCode: 0, result: { list: [], balance: [] } };
  };
  const read = new Set();
  let last;
  for (let day = 26; day <= 30; day++) {
    last = await sync('bybit', bybit, `2026-10-${day}T12:00:00Z`, last);
    for (const a of last.activities) read.add(a.externalId);
    const vouched = log.filter(r => Number(r.transactionTime) >= last.coverage.ledgerOldest);
    assert.ok(
      vouched.every(r => read.has(`bybit:${r.id}`)),
      `every entry since ${last.coverage.activityFrom} was read`,
    );
  }
  assert.equal(read.size, 12_000);
  assert.ok(last.coverage.activityFrom < '2026-05-01', 'the syncs go on past the busy week');
});

test('Bybit: more entries in a moment than can be read stop the log there', async () => {
  const bybit = url => {
    if (!url.pathname.endsWith('/transaction-log')) {
      return { retCode: 0, result: { list: [{ symbol: 'BTCUSDT', lastPrice: '60000' }], balance: [] } };
    }
    const busy = Date.parse('2026-10-01T00:00:00Z');
    const inside = Number(url.searchParams.get('startTime')) <= busy && busy <= Number(url.searchParams.get('endTime'));
    return { retCode: 0, result: { list: [], nextPageCursor: inside ? 'more' : '' } };
  };
  const { coverage, warnings } = await sync('bybit', bybit, '2026-10-28T12:00:00Z');
  assert.ok(coverage.ledgerOldest > Date.parse('2026-10-01T00:00:00Z'));
  assert.ok(warnings.some(w => /could not be read completely/.test(w)));
});

test('Kraken: more new entries than one sync reads leave the ledger unfinished until the saved ones are reached', async () => {
  const from = Date.parse('2026-10-28T00:00:00Z') / 1000;
  const ledger = Array.from({ length: 24 }, (_, i) => ({ id: `N${i}`, time: from - i * 3600 }));
  const saved = ledger.slice(16).map(e => ({
    externalId: `kraken:${e.id}`,
    date: new Date(e.time * 1000).toISOString(),
  }));
  // Two entries a page, newest first, from `end` when resuming.
  const kraken = (url, init) => {
    if (url.pathname.endsWith('/Ticker')) return { error: [], result: { XXBTZUSD: { c: ['60000', '1'] } } };
    if (!url.pathname.endsWith('/Ledgers')) return { error: [], result: { ZUSD: { balance: '200' } } };
    const body = new URLSearchParams(String(init.body));
    const rows = ledger.filter(e => !body.get('end') || e.time <= Number(body.get('end')));
    const at = Number(body.get('cursor') ?? 0);
    const entry = { type: 'deposit', subtype: '', asset: 'ZUSD', amount: '10', fee: '0', balance: '10' };
    const page = rows.slice(at, at + 2).map(e => [e.id, { ...entry, refid: e.id, time: e.time }]);
    return {
      error: [],
      result: {
        ledger: Object.fromEntries(page),
        cursor: at + 2 < rows.length ? { next: String(at + 2) } : {},
      },
    };
  };
  const whole = { historyComplete: true, activityFrom: '2025-01-01', activityTo: '2026-10-28' };
  let last = { fetchedAt: '2026-10-01T12:00:00Z', activities: saved, coverage: whole };
  const read = new Map(saved.map(a => [a.externalId, a]));
  const seen = [];
  for (let day = 28; day <= 31; day++) {
    const details = await sync('kraken', kraken, `2026-10-${day}T12:00:00Z`, last);
    for (const a of details.activities) read.set(a.externalId, a);
    seen.push(details.coverage.activityFrom ?? null);
    last = { ...details, activities: [...read.values()] };
  }
  assert.equal(seen[0], null, 'days in between are still unread');
  assert.equal(seen.at(-1), '2025-01-01', 'joined to the history read before');
  assert.equal(last.coverage.historyComplete, true);
  assert.equal(read.size, 24, 'every entry was read');
});

test('OKX: a sync that stopped partway is not mistaken for the end of the new entries', async () => {
  const day = 86_400_000;
  const end = Date.parse('2026-10-20T00:00:00Z');
  // 250 new bills over ten days, a hundred a page.
  const bills = Array.from({ length: 250 }, (_, i) => ({
    billId: String(1000 - i),
    ts: String(end - (i * 10 * day) / 250),
    ccy: 'USDT',
    balChg: '1',
    bal: '1',
    type: '1',
    subType: '11',
  }));
  const okx = failOn => {
    let calls = 0;
    return url => {
      if (url.pathname.endsWith('bills-archive')) {
        if (++calls === failOn) throw Error('down');
        const after = url.searchParams.get('after');
        const at = after ? bills.findIndex(b => b.billId === after) + 1 : 0;
        return { code: '0', data: bills.slice(at, at + 100) };
      }
      if (url.pathname.endsWith('/tickers')) return { code: '0', data: [{ instId: 'BTC-USDT', last: '60000' }] };
      return { code: '0', data: [] };
    };
  };
  const coverage = { activityFrom: '2026-07-01', activityTo: '2026-10-01' };
  const failed = await sync('okx', okx(2), '2026-10-20T12:00:00Z', { activities: [], coverage });
  assert.deepEqual([failed.activities.length, failed.coverage.activityTo], [100, '2026-10-01']);
  const next = await sync('okx', okx(0), '2026-10-20T13:00:00Z', failed);
  assert.deepEqual([next.activities.length, next.coverage.activityTo], [250, '2026-10-20']);
});

test('Kraken: a coin moved into earn is no reward, and what it earns there is', () => {
  const entry = (refid, subtype, asset, amount) => ({
    refid,
    type: 'earn',
    subtype,
    asset,
    amount,
    fee: '0',
    time: 1_790_000_000,
  });
  const rows = ledgerActivities([
    ['A', entry('move', 'allocation', 'XETH', '-2')],
    ['B', entry('move', 'allocation', 'ETH.F', '2')],
    ['C', entry('paid', 'reward', 'ETH.F', '0.01')],
  ]);
  assert.deepEqual(
    rows.map(r => [r.externalId, r.kind, r.quantity]),
    [['kraken:C', 'TradeOpen', '0.01']],
  );
});

test('Binance: trades are read from the first one on, in parts, and the next sync goes on from there', async () => {
  const trades = Array.from({ length: 4500 }, (_, i) => ({
    symbol: 'BTCUSDT',
    id: i + 1,
    price: '60000',
    qty: '0.001',
    quoteQty: '60',
    commission: '0',
    commissionAsset: 'USDT',
    time: Date.parse('2026-01-01T00:00:00Z') + i * 1000,
    isBuyer: true,
  }));
  const binance = url => {
    const q = url.searchParams;
    if (url.pathname.endsWith('/account')) return { uid: 1, balances: [{ asset: 'BTC', free: '1', locked: '0' }] };
    if (url.pathname.endsWith('/ticker/price')) return [{ symbol: 'BTCUSDT', price: '60000' }];
    if (url.pathname.endsWith('/exchangeInfo')) return { symbols: [{ symbol: 'BTCUSDT' }] };
    if (url.pathname.endsWith('/assetDividend')) return { rows: [] };
    if (!url.pathname.endsWith('/myTrades')) return [];
    // As documented: the newest trades without fromId, else those from it on.
    if (!q.has('fromId')) return trades.slice(-1000);
    return trades.filter(t => t.id >= Number(q.get('fromId'))).slice(0, 1000);
  };
  const bases = details => details.activities.filter(a => a.externalId.endsWith(':base')).map(a => a.externalId);
  const first = await sync('binance', binance, '2026-10-28T12:00:00Z');
  assert.equal(bases(first).length, 3000);
  assert.ok(bases(first).includes('binance:trade:BTCUSDT:1:base'), 'the oldest trade is read');
  assert.ok(first.warnings.some(w => /Trades of BTCUSDT are being read in parts/.test(w)));
  const next = await sync('binance', binance, '2026-10-29T12:00:00Z', first);
  assert.equal(new Set([...bases(first), ...bases(next)]).size, 4500);
  assert.ok(!next.warnings.some(w => /in parts/.test(w)));
});

test('a funding wallet the key may not read is named; any other failure stops the sync', async () => {
  const wallets = {
    binance: '/sapi/v1/asset/get-funding-asset',
    bybit: '/v5/asset/transfer/query-account-coins-balance',
    okx: '/api/v5/asset/balances',
  };
  for (const [id, path] of Object.entries(wallets)) {
    const { fields, fetch: real } = await import(`./${id}.fixture.mjs`);
    const c = connectors.get(id);
    const read = status =>
      c.read({
        credentials: c.validate(fields),
        now,
        fetch: (url, options) =>
          new URL(url).pathname === path ? Promise.resolve(new Response('{}', { status })) : real(url, options),
      });
    assert.ok(
      (await read(403)).warnings.some(w => w.startsWith('The funding wallet isn’t counted')),
      id,
    );
    await assert.rejects(read(500), { code: 'provider' }, id);
  }
});

test('a wallet source keeps its account when an address is added, and starts another for other addresses', () => {
  const connector = connectors.get('bitcoin');
  const one = connector.validate({ addresses: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' });
  const both = connector.validate({
    addresses: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT, 1Ez69SnzzmePmZX3WpEzMKTrcBF2gpNQ55',
  });
  const other = connector.validate({ addresses: '1Ez69SnzzmePmZX3WpEzMKTrcBF2gpNQ55' });
  const grown = connector.reconnect(both, one);
  assert.equal(walletId(grown), walletId(one));
  assert.equal(walletId(connector.reconnect(other, grown)), walletId(one), 'the first address taken out again');
  assert.equal(walletId(connector.reconnect(other, one)), walletId(other));
});

test('what one sync reads is shared for a minute and then let go', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ctx = { fetch: () => {}, credentials: { key: 'synthetic' } };
  let reads = 0;
  const read = () => memo(ctx, 'test', async () => ++reads);
  assert.deepEqual([await read(), await read()], [1, 1]);
  t.mock.timers.tick(60_001);
  assert.equal(await read(), 2);
});

test('a movement in US dollars is a record the history can save', async () => {
  const ledgers = {
    bybit: ['/v5/account/transaction-log', 'currency'],
    kucoin: ['/api/v1/accounts/ledgers', 'currency'],
    okx: ['/api/v5/account/bills-archive', 'ccy'],
  };
  for (const [id, [path, field]] of Object.entries(ledgers)) {
    const { fields, fetch: real } = await import(`./${id}.fixture.mjs`);
    const c = connectors.get(id);
    const fetch = async (url, options) => {
      const response = await real(url, options);
      if (new URL(url).pathname !== path) return response;
      return new Response((await response.text()).replaceAll(`"${field}":"USDT"`, `"${field}":"USD"`));
    };
    const { activities } = await c.details({ credentials: c.validate(fields), now, fetch });
    const dollars = activities.filter(a => !a.symbol || a.symbol === 'USD');
    assert.ok(dollars.length, id);
    for (const row of dollars) assert.doesNotThrow(() => validateRecord('activity', row), `${id} ${row.amount}`);
  }
});

test('a refusal is read by the provider’s own code; one it doesn’t document passes, and never blames the key', async () => {
  const known = {
    kraken: [
      [{ error: ['EAPI:Invalid key'] }, 'authentication'],
      [{ error: ['EGeneral:Permission denied'] }, 'permission'],
      [{ error: ['EGeneral:Temporary lockout'] }, 'rate_limit'],
      [{ error: ['EService:Unavailable'] }, 'provider'],
    ],
    kucoin: [
      [{ code: '400004' }, 'authentication'],
      [{ code: '400006' }, 'permission'],
      [{ code: '400002' }, 'provider'], // a clock that is off, not the key
      [{ code: '999999' }, 'provider'],
    ],
    okx: [
      [{ code: '50111' }, 'authentication'],
      [{ code: '50110' }, 'permission'],
      [{ code: '50011' }, 'rate_limit'],
      [{ code: '50102' }, 'provider'],
      [{ code: '99999' }, 'provider'],
    ],
    bitget: [
      [{ code: '40036' }, 'authentication'],
      [{ code: '40038' }, 'permission'],
      [{ code: '429' }, 'rate_limit'],
      [{ code: '40008' }, 'provider'],
      [{ code: '99999' }, 'provider'],
    ],
    bitstamp: [
      [{ status: 'error', code: 'API0005' }, 'authentication'],
      [{ status: 'error', code: 'API0003' }, 'permission'],
      [{ status: 'error', response_code: '400.002' }, 'rate_limit'],
      [{ status: 'error', code: 'API0017' }, 'provider'],
      [{ status: 'error', code: 'API9999' }, 'provider'],
      [{ status: 'error' }, 'provider'],
    ],
  };
  for (const [id, cases] of Object.entries(known)) {
    const { fields } = await import(`./${id}.fixture.mjs`);
    const c = connectors.get(id);
    for (const [body, code] of cases) {
      const fetch = async () => new Response(JSON.stringify(body));
      await assert.rejects(c.read({ credentials: c.validate(fields), now, fetch }), error => {
        assert.equal(error.code, code, `${id} ${JSON.stringify(body)}`);
        assert.equal(Boolean(error.passing), ['provider', 'rate_limit'].includes(code), id);
        return true;
      });
    }
  }
});
