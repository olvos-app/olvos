// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// SnapTrade: many brokers without public APIs, through the person’s own SnapTrade app and read-only sign-in. Docs:
// https://docs.snaptrade.com (transactions are signed, newest first, refreshed about once a day)
import { randomUUID } from 'node:crypto';

import { currencies } from '../../../shared/core/domain.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { hash } from '../../storage/history.mjs';
import { accountValue, costAndGain, details, figure, position, valuePoint, withoutCurrency } from '../lib/broker.mjs';
import { hmac } from '../lib/crypto.mjs';
import { memo } from '../lib/memo.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, createHttp, defineConnector, toAmount } from '../sdk.mjs';

const API = 'https://api.snaptrade.com';

/** JSON with keys sorted at every level (SnapTrade signs the canonical form). */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map(k => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function client(ctx) {
  const http = createHttp({ provider: 'SnapTrade', fetchImpl: ctx.fetch });
  return async (method, path, { query = {}, body } = {}) => {
    const qs = new URLSearchParams({
      clientId: ctx.credentials.clientId,
      timestamp: String(Math.floor(ctx.now().getTime() / 1000)),
      ...query,
    }).toString();
    const signature = hmac(
      'sha256',
      ctx.credentials.consumerKey,
      canonical({ content: body ?? null, path: `/api/v1${path}`, query: qs }),
      'base64',
    );
    return http.json(`${API}/api/v1${path}?${qs}`, {
      method,
      headers: { Signature: signature },
      ...(body ? { body: canonical(body) } : {}),
    });
  };
}

const user = ctx => ({ userId: ctx.credentials.userId, userSecret: ctx.credentials.userSecret });

const PAGE = 1000;
const PAGE_BUDGET = 5;
const HEAD_PAGES = 2;
const CASH_KINDS = {
  CONTRIBUTION: 'Deposit',
  WITHDRAWAL: 'Withdrawal',
  FEE: 'Fee',
  TAX: 'Tax',
  INTEREST: 'Interest',
  TRANSFER: 'Transfer',
};
const UNKNOWN_ACTIONS = /^(STOCK_DIVIDEND|SPLIT|OPTION|ADJUSTMENT)/;

/** A SnapTrade transaction's quote currency: a fiat code, or null when it is priced in a crypto asset or unknown. */
const pricedIn = (t, accountCurrency) =>
  t.priced_in == null ? accountCurrency : t.priced_in.kind === 'cash' ? t.priced_in.code || null : null;

/** One SnapTrade transaction as an Olvos activity, without its id; null when Olvos doesn't record it. */
export function transactionRow(t, accountCurrency) {
  const type = String(t.type || '').toUpperCase();
  const currency = pricedIn(t, accountCurrency);
  const amount = t.amount == null ? 0 : Number(t.amount);
  const units = Number(t.units) || 0;
  const instrument = t.instrument || null;
  const symbol = instrument?.symbol || null;
  if (!t.date || Number.isNaN(Date.parse(t.date)) || !currency || !Object.hasOwn(currencies, currency)) return null;
  if (!Number.isFinite(amount)) return null;
  // An option contract is not a lot of its underlying share, whichever way the brokerage files its trade.
  const option = instrument?.kind === 'option' || /_TO_(OPEN|CLOSE)$/.test(type);
  let kind = null;
  let extra = {};
  if (['BUY', 'SELL', 'REI', 'BUY_TO_OPEN', 'BUY_TO_CLOSE', 'SELL_TO_OPEN', 'SELL_TO_CLOSE'].includes(type)) {
    kind = option ? 'Adjustment' : type === 'SELL' ? 'TradeClose' : 'TradeOpen';
    extra = {
      symbol,
      quantity: plainNumber(Math.abs(units)),
      ...(Number(t.price) > 0 ? { price: plainNumber(t.price) } : {}),
      ...(Math.abs(Number(t.fee) || 0) > 0 ? { fees: Math.abs(Number(t.fee)).toFixed(2) } : {}),
      ...(option
        ? {
            corporateAction: { type: 'unknown', reason: 'An option transaction is not a share lot of the underlying.' },
          }
        : {}),
    };
  } else if (type === 'DIVIDEND' || type === 'SUBSTITUTE_DIVIDEND') {
    kind = 'Dividend';
  } else if (type === 'EXTERNAL_ASSET_TRANSFER_IN' || type === 'EXTERNAL_ASSET_TRANSFER_OUT') {
    // Shares moved in or out: a quantity change with no known cost.
    kind = 'Transfer';
    extra = { symbol, quantity: plainNumber(type.endsWith('IN') ? Math.abs(units) : -Math.abs(units)) };
  } else if (CASH_KINDS[type]) {
    kind = CASH_KINDS[type];
  } else if (UNKNOWN_ACTIONS.test(type)) {
    kind = 'Adjustment';
    extra = {
      symbol,
      corporateAction: {
        type: 'unknown',
        reason: `SnapTrade reports a ${type.toLowerCase().replaceAll('_', ' ')} without a verified ratio or basis.`,
      },
    };
  } else if (amount) {
    kind = 'Adjustment';
  }
  if (!kind) return null;
  return {
    date: new Date(t.date).toISOString(),
    kind,
    description: String(t.description || type || 'SnapTrade transaction').slice(0, 200),
    amount: toAmount(amount.toFixed(2), currency),
    currency,
    positionId: instrument?.id ? String(instrument.id) : null,
    ...extra,
  };
}

/**
 * The day and contents by which a row saved from the activities list, whose ids differ, is found again. An unread row
 * matches on day, kind and amount alone: the two lists file its symbol and units differently.
 */
const sameContents = (row, shiftDays = 0) => {
  const day = new Date(Date.parse(row.date) + shiftDays * DAY).toISOString().slice(0, 10);
  const head = [day, row.kind, row.amount, row.currency];
  if (row.kind === 'Adjustment' || row.corporateAction?.type === 'unknown') return head.join('|');
  return [...head, row.symbol || '', row.quantity == null ? '' : Math.abs(Number(row.quantity))].join('|');
};
const byTime = (a, b) =>
  a.date.localeCompare(b.date) ||
  String(a.price ?? '').localeCompare(String(b.price ?? '')) ||
  String(a.fees ?? '').localeCompare(String(b.fees ?? '')) ||
  a.externalId.localeCompare(b.externalId);

/**
 * Ids for this read’s rows: a saved row keeps its own, found by SnapTrade’s id or its contents, so nothing counts
 * twice. A new one takes SnapTrade’s id, else one from its contents and its place among equal rows. `unmatched` counts
 * saved rows no new row took.
 */
export function assignIds(rows, saved = []) {
  const valid = saved.filter(r => /^snaptrade:/.test(r.externalId || '') && !Number.isNaN(Date.parse(r.date)));
  // What each saved row is already known to be in the transactions list: its own id, or the alias a match gave it.
  const providerId = r => r.snaptradeTransactionId ?? (/^snaptrade:tx:(?!h:)(.+)$/.exec(r.externalId)?.[1] || null);
  const byId = new Map();
  for (const r of valid) {
    const id = providerId(r);
    if (id && !byId.has(id)) byId.set(id, r);
    const old = /^snaptrade:(?!tx:)(.+)$/.exec(r.externalId)?.[1];
    if (old && !byId.has(old)) byId.set(old, r);
  }
  // Only rows not tied to a transaction yet are matched by contents.
  const old = valid.filter(r => /^snaptrade:(?!tx:)/.test(r.externalId) && !r.snaptradeTransactionId).sort(byTime);
  const legacy = new Map();
  for (const r of old) legacy.set(sameContents(r), [...(legacy.get(sameContents(r)) || []), r]);
  const used = new Set();
  const take = key => {
    const found = (legacy.get(key) || []).find(r => !used.has(r.externalId));
    if (found) used.add(found.externalId);
    return found;
  };
  const out = rows.map(r => {
    const same = r.id && byId.get(r.id);
    if (same && !used.has(same.externalId)) {
      used.add(same.externalId);
      return { ...r, saved: same, known: true };
    }
    return { ...r, saved: null, known: false };
  });
  // Contents only after every known id, and in one fixed order (day, then id), so the same rows pair the same way.
  const order = out
    .map((r, index) => ({ r, index }))
    .filter(({ r }) => !r.saved)
    .sort((a, b) => a.r.row.date.localeCompare(b.r.row.date) || String(a.r.id).localeCompare(String(b.r.id)));
  for (const { r } of order) r.saved = take(sameContents(r.row));
  // The same transaction can fall on the next or previous day between the two lists (a trade date against a
  // timestamp in UTC): a second look one day either side, only for rows still without a saved match.
  for (const { r } of order) if (!r.saved) r.saved = take(sameContents(r.row, -1)) || take(sameContents(r.row, 1));
  const seen = new Map();
  const result = out.map(({ row, id, saved: match, known }) => {
    // Given back as saved; a row matched by contents also keeps the transaction's id, so the next sync knows it.
    if (match) return known || !id || match.snaptradeTransactionId ? match : { ...match, snaptradeTransactionId: id };
    if (id) return { ...row, externalId: `snaptrade:tx:${id}` };
    const key = hash(`${sameContents(row)}|${row.description}`);
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    return { ...row, externalId: `snaptrade:tx:h:${key.slice(0, 24)}:${n}` };
  });
  const days = rows.map(r => r.row.date.slice(0, 10)).sort();
  const unmatched = days.length
    ? old.filter(r => !used.has(r.externalId) && r.date.slice(0, 10) >= days[0] && r.date.slice(0, 10) <= days.at(-1))
        .length
    : 0;
  return Object.assign(result, { unmatched });
}

const earlier = (...days) => days.filter(Boolean).sort()[0] ?? null;

/** The day up to which progress saved without `top` had read everything: the newest saved row's, less one for UTC. */
function lastRead(ctx) {
  const days = (ctx.savedActivities?.() ?? [])
    .filter(r => /^snaptrade:/.test(r.externalId || '') && !Number.isNaN(Date.parse(r.date)))
    .map(r => Date.parse(r.date));
  return days.length ? new Date(days.reduce((a, b) => Math.max(a, b)) - DAY).toISOString().slice(0, 10) : null;
}

/**
 * One account's transactions as Olvos activities, within a page budget a sync: the newest pages, then any days between
 * them and the last sync's, then older ones. `complete` once none are left. `backfill` says where the next sync goes on:
 * `top` is the newest day read, `gap` the days unread below it, and `to` the oldest day reached (or `done`).
 */
export async function transactions(call, ctx, accountId, accountCurrency) {
  let unpriced = 0;
  let pagesLeft = PAGE_BUDGET;
  /** Pages from `endDate` (or the newest) back, until the list ends, a day before `until` is read, or `most` pages. */
  const window = async ({ endDate, until = null, most = pagesLeft }) => {
    const rows = [];
    let offset = 0;
    let total = Infinity;
    let pages = 0;
    let oldest = null;
    let newest = null;
    let ended = false;
    while (!ended && offset < total && pagesLeft > 0 && pages < most && !(until && oldest && oldest < until)) {
      const page = await call('GET', `/accounts/${accountId}/transactions`, {
        query: { ...user(ctx), ...(endDate ? { endDate } : {}), offset: String(offset), limit: String(PAGE) },
      });
      pagesLeft--;
      pages++;
      const items = Array.isArray(page?.data) ? page.data : [];
      total = Number(page?.pagination?.total ?? Infinity);
      // An empty page is the last; with an end date, a short one is too, as the total may not count that end date.
      if (!items.length || (endDate && items.length < PAGE)) ended = true;
      for (const t of items) {
        // Progress follows every row read, kept or not, so rows left out never hold it back.
        const raw = typeof t.date === 'string' && !Number.isNaN(Date.parse(t.date)) ? t.date.slice(0, 10) : null;
        if (raw && (!oldest || raw < oldest)) oldest = raw;
        if (raw && (!newest || raw > newest)) newest = raw;
        if (t.priced_in && t.priced_in.kind !== 'cash') unpriced++;
        const row = transactionRow(t, accountCurrency);
        // The day as SnapTrade wrote it: the windows' edges are in its days, not in UTC's.
        if (row) rows.push({ row, id: t.transaction_id ? String(t.transaction_id) : null, day: raw });
      }
      offset += items.length;
    }
    return { rows, complete: ended || offset >= total, oldest, newest };
  };
  const before = ctx.previous?.coverage?.snaptradeBackfill ?? null;
  const top = before && (before.top ?? lastRead(ctx));
  // While something is still to read below them, the newest pages take part of the budget, never all of it.
  const head = await window({ most: before?.done && !before.gap ? PAGE_BUDGET : HEAD_PAGES });
  let rows = head.rows;
  let reached = head.oldest;
  // Without a day the last read vouches for, nothing below these pages is known to have been read.
  let done = head.complete || Boolean(top && before.done);
  let to = (top && before.to) || head.oldest;
  let gap = null;
  if (!head.complete && top && reached) {
    // The day a sync stopped in may have gained rows since, so two reads meet only below it.
    const from = reached < top ? before.gap?.from : (before.gap?.from ?? top);
    if (from && reached >= from) gap = { from, to: earlier(reached, reached < top ? before.gap.to : null) };
  }
  /** Goes on from `day`, read again whole (endDate includes it) in place of what was read of it. */
  const goOn = async (day, until) => {
    const read = await window({ endDate: day, until });
    rows = [...rows.filter(r => r.day !== day), ...read.rows];
    reached = earlier(reached, read.oldest);
    if (read.complete) done = true;
    return read;
  };
  try {
    if (gap && pagesLeft > 0) {
      const read = await goOn(gap.to, gap.from);
      gap = read.complete || reached < gap.from ? null : { ...gap, to: reached };
    }
    if (!gap && !done && pagesLeft > 0) {
      to = earlier(to, reached);
      if (to) await goOn(to);
    }
  } catch {
    // The older read failed: the newest rows still count, and the next sync tries again from the same day.
  }
  const once = new Set();
  const read = rows.filter(r => !r.id || (!once.has(r.id) && once.add(r.id)));
  const backfill = {
    ...(done ? { done: true } : { to: gap ? to : earlier(to, reached) }),
    ...(gap ? { gap } : {}),
    ...(head.newest || top ? { top: head.newest ?? top } : {}),
  };
  // Ids are given per sync, after the short cache of the account read (see `details` below).
  return { read, complete: done && !gap, unpriced, backfill };
}

async function load(ctx) {
  return memo(ctx, 'snaptrade', async () => {
    const call = client(ctx);
    const list = await call('GET', '/accounts', { query: user(ctx) });
    const now = ctx.now().toISOString();
    const unread = [];
    const accounts = (Array.isArray(list) ? list : []).flatMap(a => {
      const currency = a.balance?.total?.currency || 'USD';
      const name = `${a.institution_name || 'Broker'} ${a.name || a.number || ''}`.trim();
      const amount = accountValue(a.balance?.total?.amount, currency, name, unread);
      if (amount === null) return [];
      return {
        externalId: `${a.id}:${currency}`,
        id: a.id,
        name,
        institution: a.institution_name || 'SnapTrade',
        kind: 'Investments',
        currency,
        amount,
        asOf: now,
      };
    });
    if (!accounts.length) {
      throw new ConnectorError('provider', unread[0] ?? 'No brokerage accounts are connected in SnapTrade yet.');
    }
    const first = accounts[0];
    const holdings = await call('GET', `/accounts/${first.id}/holdings`, { query: user(ctx) });
    // Cash in the account currency, for the value history's cash line; a sync without it leaves cash unknown.
    const cashRows = await call('GET', `/accounts/${first.id}/balances`, { query: user(ctx) }).catch(() => []);
    const cash = (Array.isArray(cashRows) ? cashRows : []).find(b => b.currency?.code === first.currency)?.cash;
    const positions = (holdings?.positions || []).map(p => {
      const s = p.symbol?.symbol || {};
      const units = Number(p.units || 0);
      const short = units < 0;
      const worth = Math.abs(units) * figure(p.price);
      const reported = figure(p.open_pnl);
      let cost = Math.abs(units) * figure(p.average_purchase_price);
      const averaged = Number.isFinite(cost);
      // The gain SnapTrade reports is worth less cost, so it gives a cost left out; a 0 beside none says neither.
      if (!averaged && !short && reported && worth - reported > 0) cost = worth - reported;
      const known = costAndGain({ cost, worth, short });
      return position({
        id: s.id || s.symbol,
        symbol: s.symbol,
        name: s.description,
        quantity: units,
        ...known,
        pnl: averaged ? (p.open_pnl ?? known.pnl) : known.pnl,
        // What its prices are in, which may not be its listing's currency.
        currency: p.currency?.code || s.currency?.code,
        openedAt: now,
        short,
      });
    });
    const costless = positions.filter(p => p.currency && (p.investedIsValue || p.invested === null)).map(p => p.symbol);
    return {
      snapshot: {
        version: 1,
        fetchedAt: now,
        accounts: accounts.map(({ id: _id, ...a }) => a),
        warnings: [
          ...unread,
          ...(accounts.length > 1 ? ['Several accounts: holdings are shown for the first one.'] : []),
        ],
      },
      // History is read per details sync, outside this short cache (see `details` below).
      account: { id: first.id, currency: first.currency },
      positions,
      warnings: [
        ...withoutCurrency('SnapTrade', positions),
        ...(costless.length
          ? [
              `SnapTrade gave no purchase cost for ${costless.slice(0, 5).join(', ')}${costless.length > 5 ? ` and ${costless.length - 5} more` : ''}, so the gain is unknown.`,
            ]
          : []),
      ],
      balances: [valuePoint(ctx, first.currency, first.amount, cash == null ? null : cash)],
    };
  });
}

export default defineConnector({
  id: 'snaptrade',
  version: 1,
  name: 'Brokers via SnapTrade',
  category: 'aggregator',
  description:
    'Charles Schwab, Fidelity, Robinhood, Vanguard, E*TRADE, Webull, Wealthsimple and 20+ other brokers, with activity history.',
  regions: ['United States', 'Canada'],
  website: 'https://snaptrade.com',
  docs: 'https://docs.snaptrade.com/docs/getting-started',
  provides: ['balances', 'positions', 'activity', 'history'],
  reach: { all: true, daily: true },
  auth: {
    type: 'redirect',
    stateless: true,
    steps: [
      'Create a SnapTrade developer account (dashboard.snaptrade.com) and copy your client ID and consumer key.',
      'Continue: you’ll choose your broker and sign in on SnapTrade’s secure page (read-only access).',
    ],
    fields: [
      { name: 'clientId', label: 'Client ID', type: 'text' },
      { name: 'consumerKey', label: 'Consumer key', type: 'secret' },
    ],
  },
  async authorize(ctx) {
    const call = client(ctx);
    const registered = await call('POST', '/snapTrade/registerUser', { body: { userId: `olvos-${randomUUID()}` } });
    if (!registered?.userSecret) throw new ConnectorError('invalid_response', 'SnapTrade did not create a user.');
    const login = await call('POST', '/snapTrade/login', {
      query: { userId: registered.userId, userSecret: registered.userSecret },
      body: { customRedirect: ctx.redirectUrl, connectionType: 'read' },
    });
    if (!/^https:\/\//.test(login?.redirectURI || '')) {
      throw new ConnectorError('invalid_response', 'SnapTrade did not return a connection link.');
    }
    return { url: login.redirectURI, pending: { userId: registered.userId, userSecret: registered.userSecret } };
  },
  async complete(ctx, query) {
    if (query.error || query.status === 'ERROR') {
      throw new ConnectorError('authorization', 'The broker connection was not completed.');
    }
    if (!ctx.pending?.userSecret) throw new ConnectorError('authorization', 'Start connecting again.');
    return { credentials: { ...ctx.credentials, userId: ctx.pending.userId, userSecret: ctx.pending.userSecret } };
  },
  read: async ctx => (await load(ctx)).snapshot,
  // History, and the ids its rows take from what this account already saved, are read here, after the cached read: a
  // preview a moment earlier must hand a details sync neither stale ids nor history read without its progress.
  details: async ctx => {
    const loaded = await load(ctx);
    const before = ctx.previous?.coverage?.snaptradeBackfill ?? null;
    let history = { read: [], complete: false, unpriced: 0, backfill: before, failed: null };
    try {
      history = await transactions(client(ctx), ctx, loaded.account.id, loaded.account.currency);
    } catch (error) {
      history.failed = error.message;
    }
    const assigned = assignIds(history.read, ctx.savedActivities?.() ?? []);
    const activities = [...assigned].sort((a, b) => b.date.localeCompare(a.date));
    const built = details(ctx, {
      positions: loaded.positions,
      activities,
      balances: loaded.balances,
      activityFrom:
        history.complete && history.read.length
          ? [...history.read.map(a => a.row.date.slice(0, 10)), ctx.previous?.coverage?.activityFrom]
              .filter(Boolean)
              .sort()[0]
          : (ctx.previous?.coverage?.activityFrom ?? null),
      activityTo: history.complete ? undefined : (ctx.previous?.coverage?.activityTo ?? null),
      warnings: [
        ...loaded.warnings,
        'Activity comes from SnapTrade’s daily refresh, with amounts signed as the brokerage reports them.',
        ...(history.complete ? [] : ['Activity history is being read in parts; sync again to complete it.']),
        ...(history.unpriced
          ? [`${history.unpriced} transactions priced in a crypto asset are left out: they have no currency amount.`]
          : []),
        ...(history.failed
          ? [`Activity history could not be read completely (${history.failed}). Sync again to continue.`]
          : []),
        ...(assigned.unmatched
          ? [
              `${assigned.unmatched} saved activity rows were not found again in SnapTrade's transactions list and may now appear twice.`,
            ]
          : []),
      ],
    });
    // How far older history has been read, for the next sync to go on from (the cached details carry it).
    return history.backfill
      ? { ...built, coverage: { ...built.coverage, snaptradeBackfill: history.backfill } }
      : built;
  },
});
