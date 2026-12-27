// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Kraken: balances and the ledger (every movement with the balance after it), with a read-only key.
// Docs: https://docs.kraken.com/api/docs/rest-api/get-ledgers-info (ledger calls cost 2 of a 15-point counter)
import { readBefore } from '../lib/broker.mjs';
import { defineExchange, hmac, pricesOf, qty, readOnlyStep, refused, sha, valueWith } from '../lib/crypto.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError } from '../sdk.mjs';

const API = 'https://api.kraken.com';
// Only these old codes carry an X (coin) or Z (currency) in front; ZETA and XION are names of their own.
const LEGACY = new Set(
  'XETC XETH XICN XLTC XMLN XREP XXBT XXDG XXLM XXMR XXRP XZEC ZAUD ZCAD ZCHF ZEUR ZGBP ZJPY ZKRW ZUSD'.split(' '),
);
const RENAMED = { XBT: 'BTC', XDG: 'DOGE' };

/** Kraken asset codes → common symbols (XXBT → BTC, ETH.S and DOT28.S staking → ETH and DOT, XETH → ETH). */
export function krakenAsset(code) {
  const [name, held] = String(code).toUpperCase().split('.');
  const base = held ? name.replace(/^([A-Z]{2,})\d{2}$/, '$1') : name;
  const plain = LEGACY.has(base) ? base.slice(1) : base;
  return RENAMED[plain] ?? plain;
}

/** The names of a code that saved rows may carry: a coin already in someone's history keeps the one it has there. */
const namedAs = saved => code => {
  const base = String(code).split('.')[0].toUpperCase();
  const former = base.length === 4 && /^[XZ]/.test(base) ? base.slice(1) : base;
  const name = krakenAsset(code);
  return former !== name && !RENAMED[former] && saved.has(former) ? former : name;
};

// Six ledger pages (300 entries) a sync keep the 15-point counter in reach; the next sync continues older entries.
const LEDGER_PAGES = 6;
const CASH = new Set(['USD', 'ZUSD']);

function sign(ctx, path, form) {
  const nonce = /nonce=(\d+)/.exec(form)[1];
  return hmac(
    'sha512',
    Buffer.from(ctx.credentials.apiSecret, 'base64'),
    Buffer.concat([Buffer.from(path), sha('sha256', nonce + form, 'buffer')]),
    'base64',
  );
}

/** The ledger as Olvos activities in USD terms: trades by reference, cash legs, transfers and rewards. */
export function ledgerActivities(entries, assetName = krakenAsset) {
  const byRef = new Map();
  for (const [id, e] of entries) {
    const key = e.refid || id;
    if (!byRef.has(key)) byRef.set(key, []);
    byRef.get(key).push({
      id,
      ...e,
      asset: assetName(e.asset),
      amount: Number(e.amount),
      fee: Number(e.fee) || 0,
      time: Number(e.time),
    });
  }
  const groups = [...byRef.values()].sort((a, b) => a[0].time - b[0].time);
  const out = [];
  let usdBalance = null;
  const usdLegs = group => group.filter(e => CASH.has(e.asset));
  for (const group of groups) {
    const cash = usdLegs(group);
    for (const e of cash) usdBalance = Number(e.balance);
    const cashAmount = cash.reduce((s, e) => s + e.amount, 0);
    const cashFee = cash.reduce((s, e) => s + e.fee, 0);
    const date = new Date(group[0].time * 1000).toISOString();
    const base = e => ({
      externalId: `kraken:${e.id}`,
      date,
      currency: 'USD',
      positionId: e.asset,
      ...(usdBalance === null ? {} : { balance: usdBalance.toFixed(2) }),
    });
    const type = group[0].type;
    const assets = group.filter(e => !CASH.has(e.asset));
    if (['trade', 'spend', 'receive', 'conversion'].includes(type)) {
      // One activity per asset leg; the cash effect belongs to the first asset leg, so it is counted once.
      assets.forEach((e, i) => {
        out.push({
          ...base(e),
          kind: e.amount >= 0 ? 'TradeOpen' : 'TradeClose',
          description: `${e.amount >= 0 ? 'Bought' : 'Sold'} ${Math.abs(e.amount)} ${e.asset}${type === 'trade' ? '' : ` (${type})`}`,
          amount: (i === 0 ? cashAmount - cashFee : 0).toFixed(2),
          symbol: e.asset,
          quantity: plainNumber(Math.abs(e.amount)),
          ...(i === 0 && cashFee ? { fees: cashFee.toFixed(2) } : {}),
        });
      });
      if (!assets.length && cash.length) {
        out.push({
          ...base(cash[0]),
          kind: 'Adjustment',
          description: `Cash ${type}`,
          amount: (cashAmount - cashFee).toFixed(2),
        });
      }
    } else if (type === 'deposit' || type === 'withdrawal' || type === 'transfer' || type === 'custodytransfer') {
      for (const e of cash) {
        out.push({
          ...base(e),
          kind: type === 'deposit' ? 'Deposit' : type === 'withdrawal' ? 'Withdrawal' : 'Transfer',
          description: `${type} USD`,
          amount: (e.amount - e.fee).toFixed(2),
        });
      }
      for (const e of assets) {
        out.push({
          ...base(e),
          kind: 'Transfer',
          description: `${type} ${e.asset}`,
          amount: '0.00',
          symbol: e.asset,
          quantity: plainNumber(e.amount - (e.amount > 0 ? 0 : e.fee)),
        });
      }
    } else if (
      ['staking', 'reward', 'dividend', 'earn'].includes(type) ||
      /earn|reward|staking/.test(group[0].subtype || '')
    ) {
      // Moving a coin into or out of earn takes it from one of its balances and adds it to another: nothing was earned.
      const net = Map.groupBy(assets, e => e.asset);
      const moved = e =>
        /allocat|migrat/.test(e.subtype || '') ||
        Math.abs(net.get(e.asset).reduce((sum, leg) => sum + leg.amount, 0)) < 1e-9;
      for (const e of assets.filter(e => e.amount > 0 && !moved(e))) {
        out.push({
          ...base(e),
          kind: 'TradeOpen',
          description: `${type} reward ${e.asset}`,
          amount: '0.00',
          symbol: e.asset,
          quantity: plainNumber(Math.abs(e.amount)),
        });
      }
      for (const e of cash) {
        out.push({ ...base(e), kind: 'Interest', description: `${type} reward USD`, amount: e.amount.toFixed(2) });
      }
    } else {
      for (const e of group) {
        out.push({
          ...base(e),
          kind: 'Adjustment',
          description: `${type}${e.subtype ? ` ${e.subtype}` : ''} ${e.asset}`,
          amount: CASH.has(e.asset) ? e.amount.toFixed(2) : '0.00',
          symbol: CASH.has(e.asset) ? null : e.asset,
          corporateAction: { type: 'unknown', reason: `Kraken ${type} entries carry no verified ratio or basis.` },
        });
      }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export default defineExchange({
  reach: { all: true },
  activity: true,
  id: 'kraken',
  name: 'Kraken',
  description: 'Spot, staking and earn balances at Kraken market prices, with the ledger for value history.',
  website: 'https://www.kraken.com',
  docs: 'https://support.kraken.com/hc/en-us/articles/360000919966-How-to-create-an-API-key',
  steps: [
    'In Kraken, open Settings → API and create a key.',
    `${readOnlyStep} (“Query Funds” and “Query Ledger Entries”).`,
    'Copy the API key and private key.',
  ],
  fields: [
    { name: 'apiKey', label: 'API key', type: 'secret' },
    { name: 'apiSecret', label: 'Private key', type: 'secret' },
  ],
  async holdings(ctx, http) {
    let tick = 0;
    const call = async (path, extra = '') => {
      const nonce = String(ctx.now().getTime() * 1000 + tick++);
      const form = `nonce=${nonce}${extra}`;
      return http.json(API + path, {
        method: 'POST',
        form,
        headers: { 'API-Key': ctx.credentials.apiKey, 'API-Sign': sign(ctx, path, form) },
      });
    };
    const balances = await call('/0/private/BalanceEx');
    const { previous = null } = ctx;
    const refusal = answer => {
      const error = String(answer?.error?.[0] ?? '');
      if (/invalid (key|signature|nonce)/i.test(error)) return refused('Kraken', 'authentication');
      if (/permission denied/i.test(error)) {
        return new ConnectorError(
          'permission',
          'This Kraken key can’t read this. Give it “Query Funds” and “Query Ledger Entries”.',
        );
      }
      return refused('Kraken', /rate limit|too many|lockout/i.test(error) ? 'rate_limit' : 'provider');
    };
    if (balances?.error?.length || typeof balances?.result !== 'object') throw refusal(balances);
    const tickers = await http.json(`${API}/0/public/Ticker`);
    const prices = pricesOf(
      Object.entries(tickers?.result ?? {}).map(([pair, ticker]) => {
        const match = /^(?:([XZ]\w{3}|USDT)ZUSD|(.+)USD)$/.exec(pair);
        return [match && krakenAsset(match[1] ?? match[2]), ticker.c?.[0]];
      }),
      'Kraken',
    );
    const heldAs = namedAs(new Set((previous?.positions ?? []).map(p => p.symbol)));
    const holdings = Object.entries(balances.result).map(([code, b]) => {
      const amount = qty(typeof b === 'object' ? b.balance : b);
      return { asset: heldAs(code), amount, usd: valueWith(prices, krakenAsset(code), amount) };
    });
    const cash = holdings.filter(h => CASH.has(h.asset)).reduce((s, h) => s + h.amount, 0);
    // Stops at the end, the page budget, or a page already saved; a cut-short read resumes at coverage.ledgerOldest.
    const known = readBefore(previous, previous?.coverage?.wholeTo ?? previous?.coverage?.activityTo);
    const entries = [];
    const warnings = [];
    let complete = false;
    let oldest = null;
    let stopped = false;
    // A history already read whole, below days still to be read.
    let wholeFrom = previous?.coverage?.wholeFrom ?? null;
    let wholeTo = previous?.coverage?.wholeTo ?? null;
    try {
      // Pass 1: newest entries until a saved page. Pass 2: continue older from where an earlier read stopped.
      let used = 0;
      const walk = async end => {
        let cursor = null;
        while (used < LEDGER_PAGES) {
          const result = await call(
            '/0/private/Ledgers',
            `&with_cursor=true${cursor ? `&cursor=${cursor}` : ''}${end ? `&end=${end}` : ''}`,
          );
          used++;
          if (result?.error?.length || typeof result?.result?.ledger !== 'object') throw refusal(result);
          const rows = Object.entries(result.result.ledger);
          entries.push(...rows);
          for (const [, e] of rows) oldest = oldest === null ? Number(e.time) : Math.min(oldest, Number(e.time));
          if (!result.result?.cursor?.next) return 'end';
          if (rows.length && rows.every(([id]) => known.has(`kraken:${id}`))) return 'known';
          cursor = result.result.cursor.next;
        }
        return 'budget';
      };
      const resume =
        previous && !previous.coverage?.historyComplete && previous.coverage?.ledgerOldest
          ? previous.coverage.ledgerOldest
          : null;
      const first = await walk(null);
      // New entries that don't reach back to a history once read whole leave days unread: they are read next, down to
      // the saved ones, and the history isn't whole until then.
      if (first === 'budget' && previous?.coverage?.historyComplete) {
        wholeFrom = previous.coverage.activityFrom ?? null;
        wholeTo = previous.coverage.activityTo ?? null;
      }
      if (first === 'end') {
        complete = true;
      } else if (first === 'known') {
        if (resume) {
          oldest = resume;
          const older = await walk(resume);
          complete = older === 'end' || (older === 'known' && wholeFrom !== null);
        } else {
          complete = Boolean(previous?.coverage?.historyComplete);
        }
      }
    } catch (error) {
      stopped = true;
      warnings.push(`The ledger could not be read completely (${error.message}) Sync again in a minute to continue.`);
    }
    const saved = ctx.savedActivities?.() ?? previous?.activities ?? [];
    const activities = ledgerActivities(entries, namedAs(new Set(saved.map(a => a.symbol))));
    const historyComplete = complete || (wholeFrom === null && Boolean(previous?.coverage?.historyComplete));
    const activityFrom = historyComplete
      ? ([...activities.map(a => a.date.slice(0, 10)), previous?.coverage?.activityFrom, wholeFrom]
          .filter(Boolean)
          .sort()[0] ?? null)
      : null;
    if (!historyComplete) warnings.push('The ledger is being read in parts; sync again in a minute to complete it.');
    return {
      holdings,
      cash,
      activities,
      activityFrom,
      activityTo: stopped ? (previous?.coverage?.activityTo ?? null) : undefined,
      coverage: {
        historyComplete,
        ...(oldest !== null && !complete ? { ledgerOldest: Math.floor(oldest) } : {}),
        ...(wholeFrom !== null && !complete ? { wholeFrom, wholeTo } : {}),
      },
      warnings: [
        'Trades are valued in USD from their USD legs; crypto-to-crypto trades and transfers carry no cash effect and no known cost.',
        ...warnings,
      ],
    };
  },
});
