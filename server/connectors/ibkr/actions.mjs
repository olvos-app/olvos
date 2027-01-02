// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Flex corporate actions and execution evidence, without inferred exchange ratios or basis allocations. Shares,
// options and bonds have lots; other kinds of contract stay unknown.
import { createHash } from 'node:crypto';

import { currencies, minor, plainAmount, toAmount as amountText } from '../../../shared/core/domain.mjs';
import { DAY } from '../../../shared/core/period.mjs';
import { buildLots, reinvestmentPairs } from '../../../shared/investments/lots.mjs';
import { ConnectorError, toAmount } from '../sdk.mjs';

const quantity = value => {
  const text = String(value ?? '').trim();
  return /^-?\d{1,12}(?:\.\d{1,12})?$/.test(text) ? text : null;
};
const positive = value => quantity(value) !== null && minor(String(value), 12) > 0n;
const absolute = value => quantity(value)?.replace(/^-/, '') ?? null;
const money = (value, currency) => {
  const text = quantity(value);
  return text !== null && Object.hasOwn(currencies, currency) ? toAmount(text, currency) : null;
};
const id = (row, prefix) =>
  `${prefix}:${row.transactionID || row.tradeID || createHash('sha256').update(JSON.stringify(row)).digest('hex')}`;
const identity = row => ({
  symbol: row.symbol ? String(row.symbol).slice(0, 40) : null,
  instrumentId: row.conid ? String(row.conid) : null,
  ...(row.isin ? { isin: String(row.isin) } : {}),
});
const unsupported = (event, reason) => ({ ...event, corporateAction: { type: 'unknown', reason } });
const sameInstrument = (left, right) =>
  left.currency === right.currency &&
  left.symbol === right.symbol &&
  (left.instrumentId && right.instrumentId ? left.instrumentId === right.instrumentId : Boolean(left.symbol));
const SCALE = 10n ** 12n;
/**
 * The price of one unit as lots count them: a share, an option contract, or a bond’s face value. Options and bonds must
 * match the reported proceeds, or stay unknown.
 */
function unitPrice(row, currency) {
  // A share's price is kept as written, so saved trades read again agree to the letter.
  if (!row.assetCategory || row.assetCategory === 'STK') return quantity(row.tradePrice);
  const price = absolute(row.tradePrice);
  const count = absolute(row.quantity);
  if (price === null || count === null) return null;
  const category = row.assetCategory;
  let unit = minor(price, 12);
  if (category === 'OPT') {
    if (!positive(row.multiplier)) return null;
    const scaled = unit * minor(String(row.multiplier), 12);
    if (scaled % SCALE) return null;
    unit = scaled / SCALE;
  } else if (category === 'BOND') {
    if (unit % 100n) return null;
    unit /= 100n;
  } else {
    return null;
  }
  const proceeds = absolute(row.proceeds);
  if (proceeds === null || !Object.hasOwn(currencies, currency)) return null;
  const cent = 10n ** BigInt(12 - currencies[currency]);
  const gap = (minor(count, 12) * unit) / SCALE - minor(proceeds, 12);
  if (gap > cent || gap < -cent) return null;
  return plainAmount(unit, 12);
}
// Options closed by the exchange rather than traded, as the statement's codes say.
const OPTION_EVENTS = { A: 'assignment', Ex: 'exercise', Ep: 'expiry' };
const optionEvent = row => {
  if (row.assetCategory !== 'OPT') return null;
  const codes = String(row.notes || row.code || '').split(/[;,\s]+/);
  const found = codes.map(code => OPTION_EVENTS[code]).filter(Boolean);
  return found.length === 1 ? found[0] : null;
};
// The ratio as a split's description states it: "SPLIT 3 FOR 1".
const SPLIT = /\bSPLIT (\d{1,12}(?:\.\d{1,12})?) FOR (\d{1,12}(?:\.\d{1,12})?)(?=$|[\s),;])/;
const reinvestment = row =>
  /(?:^|[;, ])R(?:$|[;, ])/.test(row.code || row.notes || '') ||
  /\b(?:DRIP|REINVESTMENT)\b/i.test(row.description || '');

const undated = what =>
  new ConnectorError(
    'invalid_response',
    `Interactive Brokers sent ${what === 'execution' ? 'a trade' : 'a corporate action'} without a valid date. Nothing was imported.`,
  );
const MAX_ACTIONS = 2_000;
/** A trade as it was carried out, not a lot, an order or a summary of several. */
const isExecution = row => !row.levelOfDetail || row.levelOfDetail === 'EXECUTION';
/** A row that takes back an earlier trade: "BUY (Ca.)", "SELL (Ca.)". */
export const isCancellation = row =>
  /\(Ca\.?\)/i.test(String(row.buySell || '')) || row.transactionType === 'TradeCancel';

/**
 * The executions that stand: a cancellation goes together with the trade it takes back. One whose trade was saved
 * earlier, or can't be found, stays as an unread row, so the holding isn't reported as known.
 */
export function standingExecutions(statement, saved) {
  const executions = [].concat(statement.Trades?.Trade || []).filter(isExecution);
  const gone = new Set();
  const standing = executions.filter(row => !isCancellation(row));
  const byId = Map.groupBy(standing, row => String(row.tradeID));
  const byContents = Map.groupBy(standing, row =>
    [row.conid, row.symbol, row.tradePrice, absolute(row.quantity)].join('|'),
  );
  for (const row of executions.filter(isCancellation)) {
    // Saved as a trade before cancellations were read: the saved pair cancels out.
    if (saved.has(id(row, 'execution'))) {
      gone.add(row);
      continue;
    }
    const original = row.origTradeID && Number(row.origTradeID);
    const alike = original
      ? byId.get(String(row.origTradeID))
      : byContents.get([row.conid, row.symbol, row.tradePrice, absolute(row.quantity)].join('|'));
    const matches = (alike ?? []).filter(
      other => !gone.has(other) && (original || String(row.buySell).startsWith(other.buySell)),
    );
    if (matches.length !== 1 || saved.has(id(matches[0], 'execution'))) continue;
    gone.add(row).add(matches[0]);
  }
  return executions.filter(row => !gone.has(row));
}

export function flexActivities(statement, cashActivities, { date, decode, currency, saved = new Set() }) {
  const executions = standingExecutions(statement, saved);
  const trades = executions.map(row => {
    const tradeDate = date(row.dateTime || row.tradeDate);
    const nativeCurrency = row.currency || currency;
    const buy = row.buySell === 'BUY';
    const event = {
      externalId: id(row, 'execution'),
      date: tradeDate,
      kind: buy ? 'TradeOpen' : 'TradeClose',
      description: decode(row.description || row.symbol || 'Trade').slice(0, 200),
      ...identity(row),
      currency: nativeCurrency,
      amount: money(row.proceeds, nativeCurrency) ?? '0',
      quantity: absolute(row.quantity),
      price: unitPrice(row, nativeCurrency),
      fees:
        row.ibCommissionCurrency && row.ibCommissionCurrency !== nativeCurrency
          ? null
          : money(absolute(row.ibCommission), nativeCurrency),
      direction:
        /^(?:O|C)$/.test(row.openCloseIndicator || '') &&
        (buy ? row.openCloseIndicator === 'O' : row.openCloseIndicator === 'C')
          ? 'Long'
          : 'Short',
      // Whether the trade opened or closed a position, as the broker says: with a short sale, a sell opens and a buy closes.
      ...(/^(?:O|C)$/.test(row.openCloseIndicator || '')
        ? { positionEffect: row.openCloseIndicator === 'O' ? 'open' : 'close' }
        : {}),
      leverage: 1,
      positionId: null,
      ...(optionEvent(row) ? { optionEvent: optionEvent(row) } : {}),
    };
    if (!tradeDate) throw undated('execution');
    if (isCancellation(row)) {
      return unsupported(event, 'A cancelled trade whose original was already saved or is missing.');
    }
    if (!['STK', 'OPT', 'BOND'].includes(row.assetCategory || 'STK')) {
      return unsupported(event, 'Only share, option and bond executions have supported lot evidence.');
    }
    return event.price === null && row.assetCategory && row.assetCategory !== 'STK'
      ? unsupported(event, 'The contract size does not match the reported proceeds.')
      : event;
  });
  const rawCash = [].concat(statement.CashTransactions?.CashTransaction || []).filter(row => {
    const amount = Number(String(row.amount ?? '').replace(/,/g, ''));
    return (
      !/SUMMARY/i.test(row.levelOfDetail || '') &&
      date(row.dateTime || row.reportDate) &&
      Number.isFinite(amount) &&
      amount !== 0
    );
  });
  const cash = cashActivities.map((event, index) => {
    const row = rawCash[index];
    const saved = { ...event, ...identity(row) };
    if (!/\bCASH IN LIEU\b/i.test(row.description || '')) return saved;
    const nativeCurrency = row.currency || currency;
    const disposal = {
      ...saved,
      kind: 'TradeClose',
      currency: nativeCurrency,
      amount: money(row.amount, nativeCurrency) ?? '0',
      quantity: absolute(row.quantity),
      fees: '0',
    };
    return positive(disposal.quantity) && minor(disposal.amount, currencies[nativeCurrency]) > 0n
      ? { ...disposal, corporateAction: { type: 'cashInLieu' } }
      : unsupported(disposal, 'Cash in lieu needs a reported disposed quantity and positive proceeds.');
  });
  const claimed = new Set();
  const pairOf = reinvestmentPairs(trades);
  const placeOf = new Map(trades.map((trade, index) => [trade, index]));
  const named = Map.groupBy(
    trades.flatMap((trade, index) =>
      [...new Set([String(executions[index].tradeID), String(trade.externalId)])].map(name => ({ name, trade })),
    ),
    row => row.name,
  );
  for (let index = 0; index < cash.length; index++) {
    const row = rawCash[index];
    if (cash[index].kind !== 'Dividend') continue;
    const nativeCurrency = row.currency || currency;
    const reference = row.tradeID || row.tradeExternalId;
    const linked = (reference ? (named.get(String(reference)) ?? []) : [])
      .map(found => found.trade)
      .filter(trade => sameInstrument(trade, { ...identity(row), currency: nativeCurrency }));
    const marked = reinvestment(row) || linked.some(trade => reinvestment(executions[placeOf.get(trade)]));
    const event = {
      ...cash[index],
      currency: nativeCurrency,
      amount: money(row.amount, nativeCurrency),
      quantity: quantity(row.quantity) || (linked.length === 1 ? linked[0].quantity : null),
      price: quantity(row.tradePrice) || (linked.length === 1 ? linked[0].price : null),
      corporateAction: {
        type: 'reinvestment',
        ...(linked.length === 1 ? { tradeExternalId: linked[0].externalId } : {}),
      },
    };
    if (!marked && !positive(row.quantity)) continue;
    const pair = pairOf(event);
    if (
      !pair.invalid &&
      pair.buy &&
      !claimed.has(pair.buy) &&
      (reference ? linked.length === 1 : reinvestment(executions[placeOf.get(pair.buy)]) || reinvestment(row))
    ) {
      claimed.add(pair.buy);
      cash[index] = event;
    } else {
      cash[index] = unsupported(event, 'Dividend reinvestment has no unique matching execution.');
    }
  }
  for (let index = 0; index < trades.length; index++) {
    if (reinvestment(executions[index]) && !claimed.has(trades[index])) {
      trades[index] = unsupported(trades[index], 'Reinvestment execution has no unique matching dividend.');
    }
  }

  const rows = []
    .concat(statement.CorporateActions?.CorporateAction || [])
    .filter(row => !/SUMMARY/i.test(row.levelOfDetail || ''))
    .sort((left, right) =>
      String(date(left.dateTime || left.reportDate)).localeCompare(String(date(right.dateTime || right.reportDate))),
    );
  // Each is weighed against the others; no account has as many.
  if (rows.length > MAX_ACTIONS) {
    throw new ConnectorError('invalid_response', 'Interactive Brokers sent too many corporate actions to read.');
  }
  const actions = [];
  const consumed = new Set();
  const duplicateCash = new Set();
  for (const row of rows) {
    if (consumed.has(row)) continue;
    const nativeCurrency = row.currency || currency;
    const actionDate = date(row.dateTime || row.reportDate);
    if (!actionDate) throw undated('corporate action');
    const event = {
      externalId: id(row, 'corporate-action'),
      date: actionDate,
      kind: 'Adjustment',
      description: decode(row.actionDescription || row.description || 'Corporate action').slice(0, 200),
      ...identity(row),
      currency: nativeCurrency,
      amount: money(row.proceeds ?? row.amount, nativeCurrency) ?? '0',
      quantity: absolute(row.quantity),
      positionId: null,
    };
    let result = unsupported(
      event,
      `Unsupported IBKR corporate action ${String(row.type || 'missing code').slice(0, 20)}.`,
    );
    const stock = !row.assetCategory || row.assetCategory === 'STK';
    if (stock && /\bCASH IN LIEU\b/i.test(event.description)) {
      if (
        quantity(row.quantity) !== null &&
        minor(row.quantity, 12) < 0n &&
        money(row.proceeds ?? row.amount, nativeCurrency) !== null &&
        minor(event.amount, currencies[nativeCurrency]) > 0n
      ) {
        result = { ...event, kind: 'TradeClose', fees: '0', corporateAction: { type: 'cashInLieu' } };
      } else {
        result = unsupported(event, 'Cash in lieu needs a reported disposed quantity and positive proceeds.');
      }
    } else if (stock && ['FS', 'RS'].includes(row.type)) {
      const siblings = rows.filter(
        candidate =>
          !consumed.has(candidate) &&
          candidate.type === row.type &&
          candidate.currency === row.currency &&
          candidate.conid === row.conid &&
          candidate.symbol === row.symbol &&
          date(candidate.dateTime || candidate.reportDate) === actionDate &&
          (row.actionID ? candidate.actionID === row.actionID : candidate === row),
      );
      const old = siblings.filter(
        candidate => quantity(candidate.quantity) !== null && minor(candidate.quantity, 12) < 0n,
      );
      const received = siblings.filter(candidate => positive(candidate.quantity));
      const description = decode(String(row.actionDescription || row.description || '').slice(0, 1000));
      const ratio = SPLIT.exec(description);
      let numerator, denominator, previousQuantity;
      if (siblings.length === 2 && old.length === 1 && received.length === 1) {
        numerator = quantity(received[0].quantity);
        denominator = absolute(old[0].quantity);
        previousQuantity = denominator;
        for (const sibling of siblings) {
          const text = decode(String(sibling.actionDescription || sibling.description || '').slice(0, 1000));
          const stated = SPLIT.exec(text);
          if (
            /\bFOR\b/.test(
              text
                .split(/\bSPLIT\b/)
                .slice(1)
                .join(' '),
            ) &&
            (!stated ||
              !positive(stated[1]) ||
              !positive(stated[2]) ||
              minor(received[0].quantity, 12) * minor(stated[2], 12) !== minor(denominator, 12) * minor(stated[1], 12))
          ) {
            numerator = null;
          }
        }
        for (const sibling of siblings) consumed.add(sibling);
      } else if (
        siblings.length === 1 &&
        ratio &&
        positive(ratio[1]) &&
        positive(ratio[2]) &&
        quantity(row.quantity) !== null
      ) {
        // Everything earlier in this currency: this listing's own rows (the same instrument, or one it became through
        // a change of ISIN), and other listings' too, since a holding may have arrived through a merger from one.
        const linked = new Set([event.instrumentId]);
        for (let grew = true; grew;) {
          grew = false;
          for (const into of actions) {
            if (into.corporateAction?.type !== 'exchangeIn' || into.symbol !== event.symbol) continue;
            if (!linked.has(into.instrumentId)) continue;
            const out = actions.find(
              leg =>
                leg.corporateAction?.type === 'exchange' &&
                leg.corporateAction.actionId === into.corporateAction.actionId,
            );
            if (out?.symbol === event.symbol && !linked.has(out.instrumentId)) {
              linked.add(out.instrumentId);
              grew = true;
            }
          }
        }
        const history = [...trades, ...actions].filter(
          prior =>
            prior.date < actionDate &&
            prior.symbol &&
            prior.currency === nativeCurrency &&
            (prior.symbol !== event.symbol || sameInstrument(prior, event) || linked.has(prior.instrumentId)),
        );
        const holding = buildLots(history, { currency: nativeCurrency }).find(
          holding => holding.symbol === event.symbol,
        );
        if (holding?.status === 'complete') {
          const held = minor(holding.quantity, 12);
          if ((held + minor(row.quantity, 12)) * minor(ratio[2], 12) === held * minor(ratio[1], 12)) {
            numerator = ratio[1];
            denominator = ratio[2];
            previousQuantity = holding.quantity;
          }
        }
      }
      if (
        numerator &&
        (row.type === 'FS'
          ? minor(numerator, 12) > minor(denominator, 12)
          : minor(numerator, 12) < minor(denominator, 12))
      ) {
        result = { ...event, corporateAction: { type: 'split', numerator, denominator, previousQuantity } };
      } else {
        result = unsupported(event, 'Split ratio or reported quantities are missing, ambiguous or inconsistent.');
      }
    } else if (stock && ['TC', 'IC'].includes(row.type) && row.actionID) {
      // A merger or symbol change: one leg takes the old shares, one brings the new, and their quantities give the
      // ratio. Cash alone is a sale; more parts stay unknown.
      const legs = rows.filter(
        candidate =>
          !consumed.has(candidate) &&
          candidate.type === row.type &&
          candidate.actionID === row.actionID &&
          date(candidate.dateTime || candidate.reportDate) === actionDate,
      );
      const parts = new Set(legs);
      // Every part counts: shares plus warrants or rights is not a plain exchange of shares.
      const allStock = legs.every(leg => !leg.assetCategory || leg.assetCategory === 'STK');
      // Cash in lieu of a fraction means the reported quantities are rounded: the ratio can't be read from them.
      const day = String(actionDate).slice(0, 10);
      const symbols = new Set(legs.map(leg => String(leg.symbol)));
      const fractions = [...rows, ...rawCash].some(
        other =>
          !parts.has(other) &&
          /\bCASH IN LIEU\b/i.test(other.actionDescription || other.description || '') &&
          symbols.has(String(other.symbol)) &&
          Math.abs(Date.parse(String(date(other.dateTime || other.reportDate)).slice(0, 10)) - Date.parse(day)) <=
            7 * DAY,
      );
      // Another row of the same action on another day may carry part of it, such as the cash.
      const elsewhere = [...rows, ...rawCash].some(other => other.actionID === row.actionID && !parts.has(other));
      const out = legs.filter(leg => quantity(leg.quantity) !== null && minor(leg.quantity, 12) < 0n);
      const into = legs.filter(leg => positive(leg.quantity));
      // Amounts in one currency only: legs in two are left unknown, never summed.
      const sameCurrency = legs.every(leg => (leg.currency || currency) === nativeCurrency);
      const paidBy = leg => {
        // A payment counts only as reported: `proceeds`, which `amount` repeats with either sign. None given, two that
        // differ, `amount` alone (its sign says nothing) or one too small for the currency's decimals is unknown,
        // never zero. A blank field is one not given.
        if (!sameCurrency) return null;
        const read = field => {
          const text = leg[field] === undefined || leg[field] === null ? '' : String(leg[field]).trim();
          if (text === '') return undefined;
          const value = money(text, nativeCurrency);
          if (value === null) return null;
          const amount = minor(value, currencies[nativeCurrency]);
          return !amount && Number(text) !== 0 ? null : amount;
        };
        const proceeds = read('proceeds');
        const amount = read('amount');
        if (proceeds === null || amount === null) return null;
        if (proceeds === undefined) return amount === 0n ? 0n : null;
        return amount === undefined || amount === proceeds || amount === -proceeds ? proceeds : null;
      };
      const paid = legs.map(paidBy);
      const cash = paid.some(value => value === null) ? null : paid.reduce((sum, value) => sum + value, 0n);
      // With new shares, cash counts only as paid on the old shares' leg; the new shares' leg carries none.
      const exchangeCash = out.length === 1 && into.length === 1 && paidBy(into[0]) === 0n ? paidBy(out[0]) : null;
      const legEvent = leg => ({
        ...event,
        externalId: id(leg, 'corporate-action'),
        description: decode(leg.actionDescription || leg.description || 'Corporate action').slice(0, 200),
        ...identity(leg),
        amount: '0',
        quantity: absolute(leg.quantity),
      });
      if (
        legs.length === 2 &&
        out.length === 1 &&
        into.length === 1 &&
        exchangeCash !== null &&
        exchangeCash >= 0n &&
        sameCurrency &&
        allStock &&
        !fractions &&
        !elsewhere
      ) {
        const places = currencies[nativeCurrency];
        const exchange = {
          actionId: String(row.actionID).slice(0, 80),
          numerator: absolute(into[0].quantity),
          denominator: absolute(out[0].quantity),
          ...(exchangeCash > 0n ? { cash: amountText(exchangeCash, places) } : {}),
        };
        for (const leg of legs) consumed.add(leg);
        actions.push({
          ...legEvent(out[0]),
          corporateAction: { type: 'exchange', ...exchange, toSymbol: identity(into[0]).symbol },
        });
        result = {
          ...legEvent(into[0]),
          corporateAction: { type: 'exchangeIn', ...exchange, fromSymbol: identity(out[0]).symbol },
        };
      } else if (legs.length === 1 && out.length === 1 && cash !== null && cash > 0n && allStock && !elsewhere) {
        consumed.add(out[0]);
        result = {
          ...legEvent(out[0]),
          kind: 'TradeClose',
          amount: money(out[0].proceeds ?? out[0].amount, nativeCurrency),
          fees: '0',
          corporateAction: { type: 'cashMerger' },
        };
      } else {
        result = unsupported(
          event,
          fractions
            ? 'A merger with cash in lieu of a fraction is not supported yet.'
            : 'A merger reported in more parts, or with its cash in another currency, is not supported yet.',
        );
      }
    } else if (row.assetCategory === 'BOND' && ['BM', 'TM'].includes(row.type)) {
      // A bond (or bill) repaid at maturity: a sale of the face value at what was paid out.
      result =
        quantity(row.quantity) !== null &&
        minor(row.quantity, 12) < 0n &&
        minor(event.amount, currencies[nativeCurrency]) > 0n
          ? { ...event, kind: 'TradeClose', fees: '0', corporateAction: { type: 'maturity' } }
          : unsupported(event, 'A maturity needs the repaid face value and a positive payment.');
    } else if ((stock || row.assetCategory === 'BOND') && row.type === 'DW') {
      // Delisted worthless: the holding is gone for nothing, a disposal at no proceeds.
      result =
        quantity(row.quantity) !== null &&
        minor(row.quantity, 12) < 0n &&
        // Nothing paid, as the statement says it: a payment that can't be read is no proof of that.
        quantity(row.proceeds ?? row.amount ?? '0') !== null &&
        minor(String(row.proceeds ?? row.amount ?? '0'), 12) === 0n
          ? { ...event, kind: 'TradeClose', fees: '0', corporateAction: { type: 'worthless' } }
          : unsupported(event, 'A worthless delisting (DW) needs the removed quantity and no payment.');
    } else if (stock && ['SO', 'SD'].includes(row.type)) {
      const costBasis = money(row.costBasis, nativeCurrency);
      result =
        positive(row.quantity) && costBasis !== null && minor(costBasis, currencies[nativeCurrency]) >= 0n
          ? { ...event, corporateAction: { type: row.type === 'SO' ? 'spinoff' : 'dividendInKind', costBasis } }
          : unsupported(
              event,
              'Share receipt needs positive quantity and an explicitly allocated non-negative cost basis.',
            );
    }
    if (result.corporateAction.type === 'cashInLieu' && row.transactionID) {
      const matches = cash.filter((entry, index) => rawCash[index].transactionID === row.transactionID);
      if (matches.length) {
        const matching = matches[0];
        if (
          matches.length === 1 &&
          matching.corporateAction?.type === 'cashInLieu' &&
          sameInstrument(result, matching) &&
          result.date === matching.date &&
          result.amount === matching.amount &&
          minor(result.quantity, 12) === minor(matching.quantity, 12)
        ) {
          duplicateCash.add(matching);
        } else {
          result = unsupported(result, 'Cash-in-lieu records with the same broker reference disagree.');
          for (const matching of matches) matching.corporateAction = result.corporateAction;
        }
      }
    }
    actions.push(result);
  }
  return [...cash.filter(entry => !duplicateCash.has(entry)), ...trades, ...actions].sort((left, right) =>
    left.date.localeCompare(right.date),
  );
}
