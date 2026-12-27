// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Interactive Brokers Flex Web Service: a read-only token + a saved "Flex Query" return an XML
// activity statement (account value history, open positions, trades, cash transactions).
// Docs: https://www.interactivebrokers.com/campus/ibkr-api-page/flex-web-service
import { createHash } from 'node:crypto';

import { XMLParser } from 'fast-xml-parser';

import { currencies } from '../../../shared/core/domain.mjs';
import { isIsin } from '../../../shared/core/identifiers.mjs';
import { decodeEntities } from '../../../shared/core/text.mjs';
import { VERSION } from '../../operations/useragent.mjs';
import { plainNumber } from '../lib/numbers.mjs';
import { ConnectorError, createHttp, toAmount } from '../sdk.mjs';
import { flexActivities, isCancellation, standingExecutions } from './actions.mjs';

const SEND = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest';
const HEADERS = { Accept: 'application/xml', 'User-Agent': `Olvos/${VERSION}` };
const CACHE_MS = 10 * 60_000;
// Per HTTP client, token and query: read() and details() of one sync share one statement.
const caches = new WeakMap();

// Documented Flex error codes → what the user should do.
const ERRORS = {
  1003: ['provider', 'Interactive Brokers could not generate the statement right now. Try again later.'],
  1012: [
    'authentication',
    'The Flex token has expired. Create a new token under Flex Web Service Configuration and reconnect.',
  ],
  1015: [
    'authentication',
    'The Flex token is not valid. Check it, or create a new one under Flex Web Service Configuration.',
  ],
  1014: ['credentials', 'The Flex Query ID is not valid. Copy the ID shown next to your Activity Flex Query.'],
  1016: ['permission', 'This token cannot run that Flex Query. Use a query from the same account.'],
  1017: ['provider', 'Interactive Brokers lost track of the statement request. Sync again.'],
  1018: ['rate_limit', 'Interactive Brokers is limiting requests (about 1 per second). Wait a minute and sync again.'],
  1020: ['credentials', 'Interactive Brokers rejected the request. Check the token and Flex Query ID.'],
  1021: ['provider', 'Interactive Brokers could not return the statement right now. Try again later.'],
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
  isArray: name =>
    [
      'FlexStatement',
      'EquitySummaryByReportDateInBase',
      'OpenPosition',
      'Trade',
      'CashTransaction',
      'CorporateAction',
    ].includes(name),
});

function parse(xml) {
  try {
    return parser.parse(xml);
  } catch {
    throw new ConnectorError('invalid_response', 'Interactive Brokers returned a statement Olvos could not read.');
  }
}

// Entities are left encoded by the parser (no entity expansion, for safety); decode the standard ones.
export const decode = decodeEntities;

/** Flex dates follow the query's settings: yyyyMMdd, yyyy-MM-dd or MM/dd/yyyy, optionally with a time. */
export function flexDate(value) {
  const s = String(value || '').trim();
  let m = /^(\d{4})-?(\d{2})-?(\d{2})(?:[;, T]+(\d{2}):?(\d{2}):?(\d{2}))?/.exec(s);
  if (!m) {
    const us = /^(\d{2})\/(\d{2})\/(\d{4})(?:[;, ]+(\d{2}):?(\d{2}):?(\d{2}))?/.exec(s);
    if (us) m = [us[0], us[3], us[1], us[2], us[4], us[5], us[6]];
  }
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}.000Z`;
  return Number.isFinite(Date.parse(iso)) ? iso : null;
}

const num = value => {
  const n = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};
/**
 * How a row's amounts are kept: in the account's base currency at the row's own rate, or in the row's currency when the
 * statement gives no rate for it.
 */
const inBase = (row, base) => {
  const rate = num(row.fxRateToBase);
  const native = !(rate > 0) && row.currency && row.currency !== base && Object.hasOwn(currencies, row.currency);
  const currency = native ? row.currency : base;
  return { currency, amount: value => toAmount((num(value) * (rate > 0 ? rate : 1)).toFixed(6), currency) };
};
const PASSING = new Set([1003, 1017, 1021]); // its own faults, sent with HTTP 200
const fail = code => {
  const [kind, message] = ERRORS[code] || ['provider', `Interactive Brokers returned error ${code}. Try again later.`];
  return new ConnectorError(kind, message, undefined, { passing: PASSING.has(code) || undefined });
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Request and download the Flex statement; polls while IBKR is still generating it. */
export async function fetchStatements(ctx) {
  const key = createHash('sha256').update(`${ctx.credentials.token}|${ctx.credentials.queryId}`).digest('hex');
  const fetchImpl = ctx.fetch || fetch;
  if (!caches.has(fetchImpl)) caches.set(fetchImpl, new Map());
  const cache = caches.get(fetchImpl);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.statements;
  const http = createHttp({ provider: 'Interactive Brokers', fetchImpl, timeoutMs: 60_000, maxBytes: 40_000_000 });
  const delay = ctx.flexDelayMs ?? 3000;

  const sent = parse(
    await http.text(SEND, {
      query: { t: ctx.credentials.token, q: ctx.credentials.queryId, v: 3 },
      headers: HEADERS,
    }),
  )?.FlexStatementResponse;
  if (!sent) throw new ConnectorError('invalid_response', 'Interactive Brokers returned an unexpected response.');
  if (sent.Status !== 'Success') throw fail(Number(sent.ErrorCode));
  const url = new URL(
    String(sent.Url || 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement'),
  );
  if (url.protocol !== 'https:' || !/(^|\.)interactivebrokers\.com$/.test(url.hostname)) {
    throw new ConnectorError('invalid_response', 'Interactive Brokers returned an unexpected statement address.');
  }

  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await wait(delay * Math.min(attempt, 4));
    const doc = parse(
      await http.text(url.toString(), {
        query: { t: ctx.credentials.token, q: String(sent.ReferenceCode), v: 3 },
        headers: HEADERS,
      }),
    );
    if (doc.FlexQueryResponse) {
      const statements = [].concat(doc.FlexQueryResponse.FlexStatements?.FlexStatement || []);
      if (!statements.length) {
        throw new ConnectorError(
          'provider',
          'The Flex statement contains no accounts. Check the query’s account selection.',
        );
      }
      cache.set(key, { at: Date.now(), statements });
      return statements;
    }
    const status = doc.FlexStatementResponse;
    const code = Number(status?.ErrorCode);
    if (code !== 1019 && code !== 1021) throw fail(code);
  }
  throw new ConnectorError(
    'provider',
    'Interactive Brokers is still preparing the statement. Sync again in a minute.',
    undefined,
    { passing: true },
  );
}

function baseCurrency(statement) {
  const info = statement.AccountInformation || {};
  const fromSummary = [].concat(statement.EquitySummaryInBase?.EquitySummaryByReportDateInBase || [])[0]?.currency;
  return String(info.currency || fromSummary || '').toUpperCase();
}

export function toSnapshotAccount(statement) {
  const currency = baseCurrency(statement);
  const rows = []
    .concat(statement.EquitySummaryInBase?.EquitySummaryByReportDateInBase || [])
    .filter(r => flexDate(r.reportDate))
    .sort((a, b) => flexDate(a.reportDate).localeCompare(flexDate(b.reportDate)));
  const latest = rows.at(-1);
  if (!currency || !latest) {
    throw new ConnectorError(
      'setup',
      'The Flex Query must include “Account Information” and “Net Asset Value (NAV) in Base”. Edit the query and sync again.',
    );
  }
  const total = num(latest.total);
  if (total < 0) {
    throw new ConnectorError(
      'provider',
      'The account value is negative (margin debt), which Olvos cannot show as an investment account yet.',
    );
  }
  return {
    externalId: `${statement.accountId}:${currency}`,
    name: `Interactive Brokers ${statement.accountId}`,
    institution: 'Interactive Brokers',
    kind: 'Investments',
    currency,
    amount: toAmount(total.toFixed(4), currency),
    asOf: flexDate(latest.reportDate),
  };
}

export function toDetails(statement, ctx) {
  const currency = baseCurrency(statement);
  const name = r => decode(r.description || r.symbol || 'Instrument').slice(0, 200);
  const symbol = r => (r.symbol ? String(r.symbol).slice(0, 40) : null);
  const summaryLevel = r => !r.levelOfDetail || /SUMMARY/i.test(r.levelOfDetail);

  const positions = []
    .concat(statement.OpenPositions?.OpenPosition || [])
    .filter(summaryLevel)
    .filter(p => num(p.position) !== 0)
    .map(p => ({ p, kept: inBase(p, currency) }))
    .map(({ p, kept }) => ({
      externalId: String(p.conid || p.symbol),
      instrumentId: p.conid ? String(p.conid) : null,
      name: name(p),
      symbol: symbol(p),
      copyId: null,
      copyName: null,
      openedAt: flexDate(p.openDateTime) || flexDate(statement.toDate) || ctx.now().toISOString(),
      direction: num(p.position) < 0 ? 'Short' : 'Long',
      quantity: plainNumber(Math.abs(num(p.position))),
      invested: kept.amount(Math.abs(num(p.costBasisMoney))),
      pnl: kept.amount(p.fifoPnlUnrealized),
      fees: null,
      leverage: 1,
      openPrice: num(p.costBasisPrice) || null,
      currency: kept.currency,
      quoteCurrency: p.currency || null,
      assetClass: p.subCategory === 'ETF' ? 'ETF' : p.assetCategory || null,
      ...(isIsin(p.isin) ? { isin: String(p.isin) } : {}),
      ...(p.listingExchange ? { exchange: String(p.listingExchange).slice(0, 20) } : {}),
    }));

  const saved = new Set((ctx.savedActivities?.() ?? ctx.previous?.activities ?? []).map(a => a.externalId));
  const closing = standingExecutions(statement, saved).filter(
    t => /C/.test(String(t.openCloseIndicator || '')) && !isCancellation(t) && flexDate(t.dateTime || t.tradeDate),
  );
  // A result of zero is one; a sale without any can't be counted.
  const hasResult = t => /\d/.test(String(t.fifoPnlRealized ?? ''));
  const closedTradesComplete = closing.every(hasResult);
  const trades = closing.filter(hasResult).map(t => {
    const kept = inBase(t, currency);
    const closedAt = flexDate(t.dateTime || t.tradeDate);
    const openedAt = flexDate(t.openDateTime) || closedAt;
    return {
      positionId: String(t.tradeID || t.transactionID),
      instrumentId: t.conid ? String(t.conid) : null,
      name: name(t),
      symbol: symbol(t),
      openedAt: openedAt <= closedAt ? openedAt : closedAt,
      closedAt,
      direction: String(t.buySell).toUpperCase().startsWith('SELL') ? 'Long' : 'Short',
      quantity: plainNumber(Math.abs(num(t.quantity))),
      invested: kept.amount(Math.abs(num(t.cost) || num(t.proceeds))),
      pnl: kept.amount(t.fifoPnlRealized),
      fees: t.ibCommission ? kept.amount(t.ibCommission) : null,
      leverage: 1,
      openPrice: null,
      closePrice: num(t.tradePrice) || null,
      currency: kept.currency,
      // The currency the listing itself trades in.
      quoteCurrency: t.currency || null,
      // What was traded (a share, an option, a future…), as for positions: never assumed to be a share.
      assetClass: t.subCategory === 'ETF' ? 'ETF' : t.assetCategory || null,
      copyName: null,
      externalId: String(t.tradeID || t.transactionID),
    };
  });

  const kindOf = (type, amount) => {
    const t = String(type || '').toLowerCase();
    if (t.includes('deposit') || t.includes('withdrawal')) return amount >= 0 ? 'Deposit' : 'Withdrawal';
    if (t.includes('withholding')) return 'Tax';
    if (t.includes('dividend')) return 'Dividend';
    if (t.includes('interest') && t.includes('received')) return 'Interest';
    if (t.includes('interest') || t.includes('fee') || t.includes('commission')) return 'Fee';
    return 'Adjustment';
  };
  const activities = []
    .concat(statement.CashTransactions?.CashTransaction || [])
    .filter(c => !/SUMMARY/i.test(c.levelOfDetail || '') && flexDate(c.dateTime || c.reportDate) && num(c.amount) !== 0)
    .map(c => {
      const kept = inBase(c, currency);
      return {
        externalId: String(
          c.transactionID ||
            createHash('sha256')
              .update(JSON.stringify([c.type, c.dateTime, c.amount, c.description]))
              .digest('hex')
              .slice(0, 40),
        ),
        date: flexDate(c.dateTime || c.reportDate),
        kind: kindOf(c.type, num(c.amount)),
        description: decode(c.description || c.type || 'Cash transaction').slice(0, 200),
        amount: kept.amount(c.amount),
        currency: kept.currency,
        positionId: null,
      };
    });

  const balances = []
    .concat(statement.EquitySummaryInBase?.EquitySummaryByReportDateInBase || [])
    .filter(r => flexDate(r.reportDate))
    .map(r => ({
      date: flexDate(r.reportDate).slice(0, 10),
      accounts: [
        {
          currency,
          total: toAmount(num(r.total).toFixed(4), currency),
          cash:
            r.cash != null && String(r.cash).trim() !== '' && Number.isFinite(Number(r.cash))
              ? toAmount(num(r.cash).toFixed(4), currency)
              : null,
          invested: null,
          pnl: null,
        },
      ],
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const from = flexDate(statement.fromDate)?.slice(0, 10) || balances[0]?.date || ctx.now().toISOString().slice(0, 10);
  const to = flexDate(statement.toDate)?.slice(0, 10) || balances.at(-1)?.date || from;
  return {
    version: 1,
    fetchedAt: ctx.now().toISOString(),
    positions,
    positionsEvidenceComplete:
      statement.OpenPositions != null &&
      []
        .concat(statement.OpenPositions?.OpenPosition || [])
        .filter(summaryLevel)
        .filter(p => num(p.position) !== 0)
        .every(
          p =>
            [p.costBasisMoney, p.fifoPnlUnrealized].every(
              value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value)),
            ) &&
            (p.currency === currency
              ? p.fxRateToBase == null || Number(p.fxRateToBase) > 0
              : Number(p.fxRateToBase) > 0),
        ),
    positionsAsOf: flexDate(statement.toDate)?.slice(0, 10) ?? null,
    accountExternalId: `${statement.accountId}:${currency}`,
    copies: [],
    trades: trades.sort((a, b) => b.closedAt.localeCompare(a.closedAt)),
    balances,
    activities: flexActivities(statement, activities, {
      date: flexDate,
      decode,
      currency,
      saved,
    }),
    // The statement lists every cash transaction in its period, so cash movements are complete for it.
    coverage: { from, to, activityFrom: from, activityTo: to, closedTradesComplete, lifetimeComplete: false },
    warnings: [
      `Interactive Brokers statements are end-of-day; values are as of ${to}.`,
      'Account, position and closed-trade totals are in the account’s base currency; lot executions and corporate actions retain their native currency.',
      ...(closedTradesComplete
        ? []
        : [
            'Some closed trades came without a result, so they are left out. Include realized P/L for Trades in the Flex Query.',
          ]),
    ],
  };
}
