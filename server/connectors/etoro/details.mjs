// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// eToro investment details: open positions (incl. copy portfolios), closed trades and daily balances.
import { dateValid } from '../../../shared/core/domain.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { ConnectorError } from '../sdk.mjs';
import { getEtoro } from './api.mjs';
import { moneyDecimal } from './snapshot.mjs';

/** The instrument image nearest 150 px wide, as an https address; null when eToro has none. */
export function instrumentLogo(images) {
  if (!Array.isArray(images)) return null;
  const usable = images.filter(i => {
    try {
      return typeof i?.uri === 'string' && new URL(i.uri).protocol === 'https:' && i.uri.length <= 500;
    } catch {
      return false;
    }
  });
  usable.sort((a, b) => Math.abs((Number(a.width) || 0) - 150) - Math.abs((Number(b.width) || 0) - 150));
  return usable[0]?.uri ?? null;
}

// eToro instrument type IDs (market-data/instruments → instrumentTypeID).
const TYPES = { 1: 'Currencies', 2: 'Commodities', 4: 'Indices', 5: 'Stocks', 6: 'ETF', 10: 'Crypto' };
const bad = () =>
  new ConnectorError(
    'invalid_response',
    'eToro returned unsupported investment details. Previous saved details are unchanged.',
  );
const identifier = v => {
  if (!Number.isSafeInteger(v) || v < 0) throw bad();
  return String(v);
};
const finite = v => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad();
  return v;
};
const list = v => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 50000) throw bad();
  return v;
};
const iso = v => {
  if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) throw bad();
  return new Date(v).toISOString();
};
const optionalMoney = v => (v == null ? null : moneyDecimal(finite(v)));
export function normalizePositions(data) {
  const portfolio = data?.clientPortfolio;
  if (!portfolio || !Array.isArray(portfolio.positions) || !Array.isArray(portfolio.mirrors)) throw bad();
  const positions = new Map(),
    copies = [];
  function add(p, copyId = null, copyName = null) {
    const externalId = identifier(p.positionId ?? p.positionID),
      instrumentId = identifier(p.instrumentId ?? p.instrumentID);
    const pnl = p.pnL ?? p.unrealizedPnL?.pnL;
    positions.set(externalId, {
      externalId,
      instrumentId,
      copyId,
      copyName,
      openedAt: iso(p.openDateTime),
      direction: p.isBuy === true ? 'Long' : p.isBuy === false ? 'Short' : null,
      quantity: String(finite(p.units)),
      invested: moneyDecimal(finite(p.amount)),
      pnl: optionalMoney(pnl),
      fees: optionalMoney(p.totalFees),
      leverage: finite(p.leverage),
      openPrice: finite(p.openRate),
      currency: 'USD',
    });
  }
  for (const p of portfolio.positions) add(p, p.mirrorId || p.mirrorID ? identifier(p.mirrorId ?? p.mirrorID) : null);
  for (const m of portfolio.mirrors) {
    const externalId = identifier(m.mirrorId ?? m.mirrorID),
      name = typeof m.parentUsername === 'string' ? m.parentUsername.slice(0, 120) : `Copy ${externalId}`;
    copies.push({
      externalId,
      name,
      startedAt: m.startedCopyDate ? iso(m.startedCopyDate) : null,
      cash: optionalMoney(m.availableAmount),
      deposited: optionalMoney(m.depositSummary),
      withdrawn: optionalMoney(m.withdrawalSummary),
      closedPnl: optionalMoney(m.closedPositionsNetProfit),
      currency: 'USD',
    });
    for (const p of list(m.positions)) add(p, externalId, name);
  }
  return {
    positions: [...positions.values()],
    copies,
    unrealizedPnl: optionalMoney(portfolio.unrealizedPnL),
    currency: 'USD',
  };
}
export function normalizeTrades(rows) {
  if (!Array.isArray(rows)) throw bad();
  return rows.map(t => ({
    externalId: JSON.stringify([
      identifier(t.positionId),
      iso(t.closeTimestamp),
      finite(t.units),
      finite(t.investment),
      finite(t.netProfit),
    ]),
    positionId: identifier(t.positionId),
    instrumentId: identifier(t.instrumentId),
    openedAt: iso(t.openTimestamp),
    closedAt: iso(t.closeTimestamp),
    direction: t.isBuy === true ? 'Long' : t.isBuy === false ? 'Short' : null,
    quantity: String(t.units),
    invested: moneyDecimal(t.investment),
    pnl: moneyDecimal(t.netProfit),
    fees: optionalMoney(t.fees),
    leverage: finite(t.leverage),
    // The API names the instrument, not whether this position held it: only leverage or a short proves a CFD here.
    ...(t.isBuy === false || Number(t.leverage) > 1 ? { holding: 'cfd' } : {}),
    openPrice: finite(t.openRate),
    closePrice: finite(t.closeRate),
    currency: 'USD',
  }));
}
export function normalizeBalanceHistory(data) {
  if (!data || !Array.isArray(data.snapshots)) throw bad();
  return data.snapshots
    .map(row => {
      if (!dateValid(row.date)) throw bad();
      const trading = list(row.accountSnapshots).filter(a => String(a.accountType).toLowerCase() === 'trading');
      if (!trading.length) return null;
      const accounts = trading.map(a => ({
        currency: a.currency,
        cash: optionalMoney(a.cash),
        invested: optionalMoney(a.investedAmount),
        pnl: optionalMoney(a.pnl),
        total: optionalMoney(a.total),
      }));
      return { date: row.date, accounts };
    })
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
}
/** The size a list shows, sharp on a phone's screen. */
const PICTURE = 150;
/** A public eToro profile picture over https: the largest resized one up to 150 px, else the smallest above it. */
export function avatarOf(user) {
  const pictures = Array.isArray(user?.avatars) ? user.avatars : [];
  const usable = pictures
    .filter(a => typeof a?.url === 'string' && /^https:\/\/[a-z0-9.-]+\/[^\s]{1,300}$/i.test(a.url))
    .filter(
      a => Number(a.width) > 0 && (Number(a.width) <= PICTURE || (a.type === 'Resized' && Number(a.width) <= 600)),
    )
    .sort((a, b) => Number(a.width) - Number(b.width));
  return (usable.findLast(a => Number(a.width) <= PICTURE) ?? usable[0])?.url ?? null;
}

/** How many investors a sync asks for one at a time after a list was refused: eToro allows 60 requests a minute. */
const ONE_BY_ONE = 25;
/** Failures that asking again, for fewer names, wouldn't change. */
const HOPELESS = new Set(['rate_limit', 'network', 'authentication', 'permission']);
/** Each copied investor's public profile picture, by user name; a picture that can't be read stays a letter. */
async function addAvatars(copies, options, warnings) {
  const named = copies.filter(c => !c.name.startsWith('Copy '));
  if (!named.length) return;
  const before = new Map((options.previous?.copies ?? []).map(c => [c.name, c.avatar]));
  const read = async batch => {
    const query = batch.map(c => encodeURIComponent(c.name)).join(',');
    const data = await getEtoro(`/user-info/people?usernames=${query}`, options);
    const users = Array.isArray(data?.users) ? data.users : [];
    const byName = new Map(
      users.filter(u => typeof u?.username === 'string').map(u => [u.username.toLowerCase(), avatarOf(u)]),
    );
    for (const investor of batch) investor.avatar = byName.get(investor.name.toLowerCase()) ?? null;
  };
  let left = ONE_BY_ONE;
  let missed = false;
  reading: for (let i = 0; i < named.length; i += 50) {
    const batch = named.slice(i, i + 50);
    try {
      await read(batch);
      continue;
    } catch (error) {
      missed = true;
      if (HOPELESS.has(error.code)) break;
    }
    // One name eToro doesn't answer for (closed or private) refuses the whole list: the others are asked for alone,
    // within what one sync may ask.
    for (const investor of batch) {
      if (left-- <= 0) break reading;
      try {
        await read([investor]);
      } catch (error) {
        if (HOPELESS.has(error.code)) break reading;
      }
    }
  }
  // A picture known from an earlier read stays until a newer one is.
  for (const investor of named) investor.avatar ??= before.get(investor.name) ?? undefined;
  if (missed && named.some(investor => !investor.avatar)) {
    warnings.push('Some pictures of the investors you copy could not be loaded; their initials are shown.');
  }
}

const PAGE = 100;
const PAGE_BUDGET = 10; // of closed trades a sync
const day = time => new Date(time).toISOString().slice(0, 10);

/**
 * Closed trades since a day, a budget of pages at a time. `state` is where the last sync got to: the days `from` to `to`
 * are whole once `page` is null; until then the next sync goes on from `page` of the list that starts at `start`.
 */
async function closedTrades(options, now, warnings) {
  const today = day(now);
  const earliest = day(now.getTime() - 364 * DAY); // the furthest back eToro answers for
  const coverage = options.previous?.coverage ?? {};
  // A read from before the state was kept says the same in its page number.
  const saved =
    coverage.closedRead ??
    (Number.isInteger(coverage.nextPage) && coverage.windowFrom
      ? {
          from: coverage.windowFrom,
          start: coverage.windowFrom,
          to: coverage.apiTo ?? coverage.to,
          page: coverage.nextPage,
        }
      : null);
  const trades = new Map();
  let state = { from: earliest, start: earliest, to: today, page: 1 };
  if (saved?.page) {
    // The list starts later each day, so pages move up by the trades that left it (if it lists the oldest first).
    const start = [saved.start, earliest].sort().at(-1);
    const left = (options.previous?.trades ?? []).filter(t => t.closedAt >= saved.start && t.closedAt < start).length;
    state = { ...saved, start, page: Math.max(1, saved.page - Math.ceil(left / PAGE)) };
  } else if (saved && day(Date.parse(saved.to) - DAY) >= earliest) {
    state = { from: saved.from, start: day(Date.parse(saved.to) - DAY), to: today, page: 1 };
  }
  let pages = 0;
  let error = null;
  try {
    while (pages < PAGE_BUDGET && state.page) {
      const path = `/trading/info/trade/history?minDate=${state.start}&page=${state.page}&pageSize=${PAGE}`;
      const batch = normalizeTrades(await getEtoro(path, options));
      pages++;
      const before = trades.size;
      for (const t of batch) trades.set(t.externalId, t);
      if (batch.length < PAGE) {
        // Trades closed since a read that took several syncs began are read next, from the day it began.
        const whole = state.to >= today;
        state = whole
          ? { ...state, page: null }
          : { from: state.from, start: day(Date.parse(state.to) - DAY), to: today, page: 1 };
      } else if (trades.size === before) {
        warnings.push('eToro sent the same page of closed trades twice, so reading them stopped there.');
        break;
      } else {
        state = { ...state, page: state.page + 1 };
      }
    }
  } catch (cause) {
    error = cause instanceof ConnectorError ? cause.message : 'Could not read closed trades.';
    warnings.push(error);
  }
  return { trades, pages, error, state };
}

export async function readEtoroDetails(options) {
  const now = options.now?.() || new Date(),
    from = new Date(now);
  from.setUTCDate(from.getUTCDate() - 364);
  const fromDate = from.toISOString().slice(0, 10),
    toDate = now.toISOString().slice(0, 10),
    warnings = [];
  const current = normalizePositions(await getEtoro('/trading/info/real/pnl', options));
  const { trades, pages, error: historyError, state } = await closedTrades(options, now, warnings);
  const historyComplete = state.page === null;
  let balances = [];
  let balanceError = null;
  try {
    balances = normalizeBalanceHistory(
      await getEtoro(
        `/balances/history?fromDate=${fromDate}&toDate=${toDate}&accountTypes=Trading&displayCurrency=USD&includeSubAccounts=false`,
        options,
      ),
    );
  } catch (error) {
    balanceError = error instanceof ConnectorError ? error.message : 'Could not read balance history.';
    warnings.push(`Balance history is unavailable for this connection. ${balanceError}`);
  }
  const all = [...current.positions, ...trades.values()],
    ids = [...new Set(all.map(p => p.instrumentId))],
    names = new Map();
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const data = await getEtoro(`/market-data/instruments?instrumentIds=${ids.slice(i, i + 100).join(',')}`, options);
      if (!Array.isArray(data.instrumentDisplayDatas)) throw bad();
      for (const item of data.instrumentDisplayDatas) {
        const id = identifier(item.instrumentID ?? item.instrumentId);
        names.set(id, {
          name:
            typeof item.instrumentDisplayName === 'string'
              ? item.instrumentDisplayName.slice(0, 200)
              : `Instrument ${id}`,
          symbol: typeof item.symbolFull === 'string' ? item.symbolFull.slice(0, 80) : null,
          // eToro's own logo for the instrument: exact, so no ticker has to be guessed for it.
          logo: instrumentLogo(item.images),
          type: TYPES[Number(item.instrumentTypeID ?? item.instrumentTypeId)] ?? null,
        });
      }
    }
  } catch {
    warnings.push('Some instrument names could not be loaded; provider IDs remain visible.');
  }
  await addAvatars(current.copies, options, warnings);
  for (const row of all) {
    const { type = null, ...info } = names.get(row.instrumentId) || {
      name: `Instrument ${row.instrumentId}`,
      symbol: null,
    };
    Object.assign(row, info);
    // Leveraged eToro positions are CFDs, whatever the underlying.
    if ('direction' in row) row.assetClass = Number(row.leverage) > 1 && type !== 'Currencies' ? 'CFD' : type;
  }
  warnings.push(
    'Trading history is limited to the requested 364-day API window. Earlier trades require account statements. Deposits, withdrawals and tax reporting are not reconstructed from closed trades.',
  );
  if (!historyComplete) {
    warnings.push(
      'Older closed trades are still being read; the next sync goes on. Results count the ones read so far.',
    );
  }
  return {
    version: 1,
    fetchedAt: now.toISOString(),
    ...current,
    trades: [...trades.values()].sort((a, b) => b.closedAt.localeCompare(a.closedAt)),
    balances,
    coverage: {
      from: fromDate,
      to: toDate,
      windowFrom: state.from,
      nextPage: state.page,
      closedRead: state,
      closedTradesComplete: historyComplete,
      pages,
      historyError,
      balanceError,
      lifetimeComplete: false,
    },
    warnings,
  };
}
