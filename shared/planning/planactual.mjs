// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Scheduled investment buys against exact, dated account activity; missing evidence stays unknown.
import { convertMinor } from '../core/currency.mjs';
import { currencies, minor, owned, toAmount } from '../core/domain.mjs';
import { addDays, monthEnd, shiftMonth } from '../core/period.mjs';
import { buyDates, normalise } from './monthly.mjs';

/** A plan line that follows a copied trader: matched by the trader's name, never by a symbol. */
const isCopy = line => line.assetClass === 'Copy';
const readDay = reading => reading.observedAt.slice(0, 10);
/** Why deposits into an account aren't known when its source never dates them; the statement route only where one is. */
export const DEPOSIT_REASONS = {
  none: 'This account’s source doesn’t say when money was deposited, so its deposits aren’t known.',
  statement:
    'This account’s connection doesn’t say when money was deposited. An account statement from the same source does: import one to follow deposits.',
  file: 'This account’s deposits come from its imported statements, and none covers this period: import one that does.',
};
export const COPY_REASONS = {
  undated:
    'This source doesn’t date money put into a copy. Its totals are kept from each daily read, so a period can be followed once there is a read from the day before it.',
  unread: 'No read of this copy since the period started.',
  boundary:
    'Money went into the copy between a read before this period and the first one in it, so which period it belongs to isn’t known.',
  buyDay:
    'The copy was only read on days a buy was due, so whether that day’s money came before or after the read isn’t known.',
  twice: 'Two copies of this trader ran in this period, so their totals can’t be told apart.',
  broken: 'The copy’s total fell, restarted or changed currency between two syncs, so what was put in isn’t known.',
};
/**
 * What was put into a copy over a period: the growth of its total between two reads inside it. Unknown when money could
 * belong to either side of a read, or the reads differ in copy or currency.
 */
function copyAdded(readings, name, start, to, line) {
  const own = readings
    .filter(reading => sameName(reading.name, name))
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt) || String(a.copyId).localeCompare(String(b.copyId)));
  const before = own.filter(reading => readDay(reading) < start).at(-1);
  if (!before || readDay(before) < addDays(start, -1)) return { reason: COPY_REASONS.undated };
  const months = [];
  for (let month = start.slice(0, 7); month <= to.slice(0, 7); month = shiftMonth(month, 1)) months.push(month);
  const first = `${line.startMonth}-01`;
  const due = new Set(months.flatMap(month => buyDates(line, month)).filter(day => day >= first && day >= start));
  const reads = own.filter(
    reading => reading !== before && reading.observedAt >= before.observedAt && readDay(reading) <= to,
  );
  const after = reads.findLast(reading => !due.has(readDay(reading)));
  if (!after) return { reason: reads.length ? COPY_REASONS.buyDay : COPY_REASONS.unread };
  // From the whole of the eve's day, so another copy read then is seen whatever its time; each copy has one read a
  // day, so once every read is the same copy the eve's read is the window's first.
  const window = own.filter(reading => readDay(reading) >= readDay(before) && reading.observedAt <= after.observedAt);
  // Another copy of the trader in the window: two at once when both were read on the eve or the first is read again
  // after the other appears, else a restart (a new total that can't be compared with the old one).
  const other = window.find(reading => reading.copyId !== before.copyId);
  if (other) {
    const both =
      window.some(reading => reading.copyId !== before.copyId && readDay(reading) === readDay(before)) ||
      window.some(
        reading => reading.copyId === before.copyId && reading !== before && reading.observedAt >= other.observedAt,
      );
    return { reason: both ? COPY_REASONS.twice : COPY_REASONS.broken };
  }
  if (window.some(reading => reading.currency !== before.currency)) return { reason: COPY_REASONS.broken };
  const amounts = window.map(reading => minor(reading.deposited, currencies[reading.currency]));
  if (amounts.some((amount, i) => i > 0 && amount < amounts[i - 1])) return { reason: COPY_REASONS.broken };
  if (amounts[1] !== amounts[0]) return { reason: COPY_REASONS.boundary };
  return { from: window[1], after, added: amounts.at(-1) - amounts[1] };
}
/** Actual against due, in minor units: on plan within `tolerance` percent, else behind or ahead; unknown stays so. */
function statusOf(due, actual, tolerance) {
  if (actual === null || due === null) return 'unknown';
  const difference = actual - due;
  const distance = difference < 0n ? -difference : difference;
  if (distance * 10000n <= due * BigInt(Math.round(tolerance * 100))) return 'on-plan';
  return difference < 0n ? 'behind' : 'ahead';
}
const sameName = (a, b) =>
  typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

export function planActual({ plan, accounts, month, today, tolerance = 5, ratesAt = () => null, yearWindow = null }) {
  // A line is compared in its own currency (the plan's unless set); totals are in the plan's.
  const lineCurrency = line => line.currency ?? plan.currency;
  const moneyIn = (value, code) => toAmount(value, currencies[code]);
  const amountIn = (value, code) => minor(String(value), currencies[code]);
  const money = value => moneyIn(value, plan.currency);
  /** An amount (in minor units of `code`) in the plan's currency at the rates of `date`; null without a rate. */
  const toPlan = (value, code, date) => {
    // Nothing needs no rate: a zero stays zero in any currency.
    if (code === plan.currency || value === 0n) return value;
    try {
      return convertMinor(moneyIn(value, code), code, plan.currency, ratesAt(date));
    } catch {
      return null;
    }
  };
  const status = (due, actual) => statusOf(due, actual, tolerance);
  const schedule = (line, from, to, budget = false) => {
    const code = lineCurrency(line);
    const amount = value => amountIn(value, code);
    let total = 0n;
    const normalized = normalise(line);
    let reserve = amount(line.reserve ?? 0);
    for (let cursor = line.startMonth; cursor <= to.slice(0, 7); cursor = shiftMonth(cursor, 1)) {
      const initial = reserve;
      const dates = buyDates(normalized, cursor);
      for (const date of dates) {
        reserve += amount(normalized.perBuy);
        const trade = reserve >= amount(line.minTrade ?? 0) ? reserve : 0n;
        reserve -= trade;
        if (date >= from && date <= to) total += budget ? amount(normalized.perBuy) : trade;
      }
      const logged = plan.log?.[cursor]?.[line.id];
      if (logged !== undefined) {
        reserve = initial + BigInt(dates.length) * amount(normalized.perBuy) - amount(logged);
        if (reserve < 0n) reserve = 0n;
      }
    }
    return total;
  };
  const convert = (activity, account, target) => {
    try {
      const currency = activity.currency;
      const native = minor(activity.amount, currencies[currency]);
      const positive = toAmount(native < 0n ? -native : native, currencies[currency]);
      const share = owned({ ...account, currency }, positive);
      return convertMinor(share, currency, target, ratesAt(activity.date.slice(0, 10)));
    } catch {
      return null;
    }
  };
  const period = (from, to, fullTo) => {
    const measure = (lines, kind) => {
      // One line's buys are compared in that line's currency; deposits for the whole plan in the plan's.
      const target = kind === 'TradeOpen' ? lineCurrency(lines[0]) : plan.currency;
      const money = value => moneyIn(value, target);
      const reasons = new Set();
      // A line without a rate leaves the total unknown (null), never counted as nothing planned.
      const scheduled = until =>
        lines.reduce((sum, line) => {
          const value = schedule(line, from, until, kind === 'Deposit');
          const converted = kind === 'TradeOpen' ? value : toPlan(value, lineCurrency(line), until);
          if (converted === null) reasons.add('A dated exchange rate is missing.');
          return sum === null || converted === null ? null : sum + converted;
        }, 0n);
      const copy = kind === 'TradeOpen' && isCopy(lines[0]);
      // Money into a copy is a copy movement naming the trader; anything else is a buy or a deposit.
      const wanted = copy ? 'CopyTransfer' : kind;
      const ids = [...new Set(lines.flatMap(line => line.accountIds ?? []))];
      const startOf = id => {
        const earliest = lines
          .filter(line => line.accountIds?.includes(id))
          .map(line => `${line.startMonth}-01`)
          .sort()[0];
        return earliest > from ? earliest : from;
      };
      // A history that stops inside the period is judged up to its last day, and says so; one that misses the
      // period's start, or ends before it, leaves the period unknown.
      let through = to;
      // A source with no dated copy money is read through the copy's daily totals instead, up to the latest one.
      const readingsOf = id => {
        const details = accounts.find(item => item.account.id === id)?.details;
        return copy && !(details?.activities ?? []).some(item => item.kind === 'CopyTransfer')
          ? (details?.copyTotals ?? [])
          : null;
      };
      for (const id of ids) {
        const readings = readingsOf(id);
        if (readings) {
          const found = copyAdded(readings, lines[0].name, startOf(id), to, lines[0]);
          if (found.after && readDay(found.after) < through) through = readDay(found.after);
          continue;
        }
        const coverage = accounts.find(item => item.account.id === id)?.coverage;
        if (coverage && coverage.from <= startOf(id) && coverage.to >= startOf(id) && coverage.to < through) {
          through = coverage.to;
        }
      }
      const planned = scheduled(fullTo);
      const due = scheduled(through);
      const buys = [];
      const observed = [];
      let total = 0n;
      if (!ids.length || lines.some(line => !line.accountIds?.length)) {
        reasons.add('Link the accounts used by this plan.');
      }
      if (kind === 'TradeOpen' && !copy && !lines[0].symbol && !lines[0].isin) {
        reasons.add('Link an exact symbol or ISIN.');
      }
      for (const id of ids) {
        const linked = accounts.find(item => item.account.id === id);
        const details = linked?.details;
        const start = startOf(id);
        const activities = details?.activities ?? [];
        // A source that never reports copy money has one reason to give; its history's dates add nothing to it.
        const noCopyMoney = copy && !activities.some(item => item.kind === 'CopyTransfer');
        const covered = details && linked.coverage && linked.coverage.from <= start && linked.coverage.to >= start;
        // Uncovered deposits: the reason comes from what the source declares about dating them (`deposits`), never
        // from rows that happen to be missing. Purchases and copy money never stand in for deposits.
        if (kind === 'Deposit' && !covered && DEPOSIT_REASONS[linked?.deposits]) {
          reasons.add(DEPOSIT_REASONS[linked.deposits]);
        } else if (!noCopyMoney && !covered) {
          reasons.add('Account history does not cover this period.');
        }
        const found = noCopyMoney ? copyAdded(readingsOf(id), lines[0].name, start, through, lines[0]) : null;
        if (found?.reason) {
          reasons.add(found.reason);
        } else if (found) {
          const currency = found.after.currency;
          const converted = convert(
            { amount: toAmount(found.added, currencies[currency]), currency, date: found.after.observedAt },
            linked.account,
            target,
          );
          if (converted === null) reasons.add('A dated exchange rate is missing.');
          else total += converted;
          // Money seen added between two reads: not a buy, and not dated to a day.
          if (found.added > 0n) {
            observed.push({
              from: found.from.observedAt,
              to: found.after.observedAt,
              accountId: id,
              accountName: linked.account.name,
              amount: converted === null ? null : money(converted),
            });
          }
        } else if (
          kind === 'TradeOpen' &&
          !copy &&
          !activities.some(item => item.kind === kind) &&
          details?.coverage?.tradeOpenComplete !== true
        ) {
          reasons.add('This source has no buy history.');
        }
        const seen = new Set();
        for (const activity of activities) {
          const date = activity.date.slice(0, 10);
          if (activity.kind !== wanted || date < start || date > through) continue;
          if (activity.externalId && seen.has(activity.externalId)) continue;
          if (copy) {
            // Only money put into this trader's copy counts; money taken back out is not a buy.
            if (!sameName(activity.description, lines[0].name) || !String(activity.amount).startsWith('-')) continue;
          }
          if (activity.externalId) seen.add(activity.externalId);
          if (kind === 'TradeOpen' && !copy) {
            const line = lines[0];
            const position = [...(details.positions ?? []), ...(details.trades ?? [])].find(
              item =>
                activity.positionId &&
                (item.externalId === activity.positionId || item.positionId === activity.positionId),
            );
            const symbol = activity.symbol || position?.symbol;
            const isin = activity.isin || position?.isin;
            if (line.isin ? !isin : !symbol) reasons.add('Some buys lack the linked asset identity.');
            if (!(line.isin ? isin === line.isin : symbol === line.symbol)) continue;
          }
          const converted = convert(activity, linked.account, target);
          if (converted === null) reasons.add('A dated exchange rate is missing.');
          else total += converted;
          buys.push({
            date,
            accountId: id,
            accountName: linked.account.name,
            amount: converted === null ? null : money(converted),
          });
        }
        if (kind === 'TradeOpen' && !copy) {
          const line = lines[0];
          const identities = [...activities, ...(details?.positions ?? []), ...(details?.trades ?? [])];
          if (!identities.some(item => (line.isin ? item.isin === line.isin : item.symbol === line.symbol))) {
            reasons.add('The linked asset is not matched in this account.');
          }
        }
      }
      if (kind === 'TradeOpen') {
        const line = lines[0];
        // Two lines for the same asset (or the same copied trader) on one account would each claim the same buys.
        const same = other =>
          copy
            ? isCopy(other) && sameName(other.name, line.name)
            : !isCopy(other) &&
              (line.isin && other.isin ? other.isin === line.isin : line.symbol && other.symbol === line.symbol);
        if (
          plan.lines.some(
            other => other.id !== line.id && same(other) && other.accountIds?.some(id => ids.includes(id)),
          )
        ) {
          reasons.add('Two plan lines share this asset and account; buys cannot be assigned twice.');
        }
      }
      const actual = reasons.size ? null : total;
      return {
        currency: target,
        planned: planned === null ? null : money(planned),
        due: due === null ? null : money(due),
        actual: actual === null ? null : money(actual),
        status: status(due, actual),
        reasons: [...reasons],
        ...(through < to ? { through } : {}),
        ...(observed.length ? { observed } : {}),
        buys: buys.sort((left, right) => right.date.localeCompare(left.date)),
      };
    };
    const lines = plan.lines.filter(line => line.startMonth <= fullTo.slice(0, 7));
    const rows = lines.map(line => ({
      id: line.id,
      name: line.name,
      since: `${line.startMonth}-01`,
      ...measure([line], 'TradeOpen'),
    }));
    // Totals in the plan's currency: each line's figures at the rates of the period's end.
    const inPlan = (row, key, date) =>
      row[key] === null ? null : toPlan(amountIn(row[key], row.currency), row.currency, date);
    // A part without a rate leaves the sum unknown (null), not smaller.
    const sum = list => list.reduce((total, value) => (total === null || value === null ? null : total + value), 0n);
    const dues = rows.map(row => inPlan(row, 'due', to));
    const actuals = rows.map(row => inPlan(row, 'actual', to));
    const known =
      rows.every(row => row.actual !== null) &&
      actuals.every(value => value !== null) &&
      dues.every(value => value !== null);
    const due = sum(dues);
    const actual = known ? sum(actuals) : null;
    const planned = sum(rows.map(row => inPlan(row, 'planned', fullTo)));
    return {
      from,
      to,
      rows,
      planned: planned === null ? null : money(planned),
      due: due === null ? null : money(due),
      actual: actual === null ? null : money(actual),
      status: status(due, actual),
      ...checked(rows),
      deposits: measure(lines, 'Deposit'),
    };
  };
  const lastDay = monthEnd(month);
  return {
    currency: plan.currency,
    month,
    today,
    tolerance,
    monthResult: period(`${month}-01`, today < lastDay ? today : lastDay, lastDay),
    yearResult: yearWindow
      ? period(yearWindow.from, yearWindow.to, yearWindow.to)
      : period(`${today.slice(0, 4)}-01-01`, today, today),
  };
}

/**
 * How far a period's total was checked: one day when every line stops on the same one, or `mixed` when lines stop
 * on different days (or some reach the end and others don't), never one reassuring date for all.
 */
function checked(rows) {
  const days = new Set(rows.map(row => row.through ?? 'end'));
  if (!rows.some(row => row.through)) return {};
  return days.size === 1 ? { through: rows[0].through } : { throughMixed: true };
}

const dayBefore = month => addDays(`${month}-01`, -1);

/**
 * Plan against actual across a plan's saved versions, each month against the version in force; the year adds up
 * versions sharing a currency, else follows the current one. `versions`: [{ from, until, plan }], oldest first.
 */
export function planActualOver({ versions, accounts, month, today, tolerance = 5, ratesAt = () => null }) {
  const current = versions.at(-1);
  const at = versions.find(v => v.from <= month && (!v.until || month < v.until)) ?? current;
  const result = planActual({ plan: at.plan, accounts, month, today, tolerance, ratesAt });
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const inYear = versions.filter(v => (!v.until || dayBefore(v.until) >= yearStart) && `${v.from}-01` <= today);
  if (inYear.length < 2 || inYear.some(v => v.plan.currency !== current.plan.currency)) {
    return at === current
      ? result
      : {
          ...result,
          yearResult: planActual({ plan: current.plan, accounts, month, today, tolerance, ratesAt }).yearResult,
        };
  }
  const parts = inYear.map(v => {
    const from = `${v.from}-01` > yearStart ? `${v.from}-01` : yearStart;
    const to = v.until && dayBefore(v.until) < today ? dayBefore(v.until) : today;
    return planActual({ plan: v.plan, accounts, month, today, tolerance, ratesAt, yearWindow: { from, to } })
      .yearResult;
  });
  return { ...result, yearResult: combine(parts, current.plan.currency, tolerance) };
}

/** Periods of the same plan currency added up: totals, and each line by its id. */
function combine(parts, currency, tolerance) {
  const status = (due, actual) => statusOf(due, actual, tolerance);
  const add = (list, code = currency) => {
    const money = value => toAmount(value, currencies[code]);
    const amount = value => minor(String(value), currencies[code]);
    // A part with an unknown figure leaves the sum unknown (null).
    const total = key => list.reduce((s, x) => (s === null || x[key] === null ? null : s + amount(x[key])), 0n);
    const due = total('due');
    const planned = total('planned');
    const known = list.every(x => x.actual !== null);
    const actual = known ? total('actual') : null;
    return {
      ...(code !== currency || list.some(x => x.currency) ? { currency: code } : {}),
      planned: planned === null ? null : money(planned),
      due: due === null ? null : money(due),
      actual: actual === null ? null : money(actual),
      status: status(due, actual),
      reasons: [...new Set(list.flatMap(x => x.reasons ?? []))],
      // The earliest day a part was checked to, so the year says it too.
      ...(list.some(x => x.through) ? { through: list.flatMap(x => (x.through ? [x.through] : [])).sort()[0] } : {}),
      ...(list.some(x => x.observed) ? { observed: list.flatMap(x => x.observed ?? []) } : {}),
      buys: list.flatMap(x => x.buys ?? []).sort((left, right) => right.date.localeCompare(left.date)),
    };
  };
  const byId = new Map();
  for (const row of parts.flatMap(p => p.rows)) byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
  // A line whose currency changed during the year adds up its periods in its latest currency only.
  const rows = [...byId.values()].map(all => {
    const code = all.at(-1).currency ?? currency;
    const list = all.filter(r => (r.currency ?? currency) === code);
    return { id: all[0].id, name: all.at(-1).name, since: list.map(r => r.since).sort()[0], ...add(list, code) };
  });
  const total = add(parts.map(p => ({ planned: p.planned, due: p.due, actual: p.actual })));
  return {
    from: parts[0].from,
    to: parts.at(-1).to,
    rows,
    planned: total.planned,
    due: total.due,
    actual: total.actual,
    status: total.status,
    ...checked(rows),
    deposits: add(parts.map(p => p.deposits)),
  };
}
