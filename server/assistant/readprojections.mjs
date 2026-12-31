// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What each read tool answers, one function a tool, over the context readtools.mjs works out (period, rates, money).
import { createHash } from 'node:crypto';

import { counts } from '../../shared/accounts/accountstatus.mjs';
import { convertMinor } from '../../shared/core/currency.mjs';
import {
  currencies,
  owned,
  ownedTransactions,
  pendingTransactions,
  settled,
  shareOut,
  spendingParts,
} from '../../shared/core/domain.mjs';
import { accountsFor } from '../../shared/core/ownership.mjs';
import { addDays } from '../../shared/core/period.mjs';
import { limitAmount } from '../../shared/investments/limits.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { holdings } from '../accounts/accountinsights.mjs';
import { fail } from '../lib/errors.mjs';
import { TONES_KEY } from '../markets/news.mjs';
import { followedListings } from '../operations/alerts.mjs';
import { createSignalWatch } from '../operations/signalwatch.mjs';

/**
 * A function per tool. Each adds what it couldn't work out to `unknown`, and leaves it null in its answer.
 * @param {import('../figures.mjs').Figures} figures
 */
export function createReadProjections(store, { analytics, recurring, budgets, goals, limits, snapshots, events }) {
  return {
    accounts({ accounts, balance }) {
      return {
        accounts: accounts.map(account => ({
          id: account.id,
          name: account.name,
          kind: account.kind,
          currency: account.currency,
          balance: account.balanceUnknown ? null : account.amount,
          ownershipPercent: account.share ?? 100,
          ownedBalance: account.balanceUnknown ? null : owned(account),
          reportingValue: balance(account),
        })),
      };
    },
    net_worth({ all, input, to, currency, today, accounts, rates, unknown, decimal, total, balance, ratesOn }) {
      const byId = new Map(all.map(account => [account.id, account]));
      const worth = (rows, at = rates) =>
        total(
          rows.map(account => {
            const amount = balance(account, at);
            return amount === null ? null : account.kind === 'Debt' ? `-${amount}` : amount;
          }),
        );
      // Each month at its own day's rate, as the Overview has it.
      const dated = ratesOn(today);
      const history = snapshots.months({ currency, rates, ratesOn: dated, today, record: false, detail: true });
      const shown = history.rows
        .map((row, i) => ({
          ...row,
          date: row.running ? today : row.date, // the running month is as of today
          before: history.rows[i - 1] ?? null,
        }))
        .filter(row => row.date >= (input.from ?? '0000-01-01') && row.date <= to);
      // A month that leaves an account out (no rate, or no balance known) has no amount, and the next one no change.
      const months = shown.map(row => ({
        month: row.month,
        date: row.date,
        amount: row.whole ? decimal(row.netWorth) : null,
        change: row.whole && row.before?.whole ? decimal(row.change) : null,
        saved: decimal(row.saved),
        rebuilt: row.rebuilt,
        running: row.running,
      }));
      const data = {
        asOf: today,
        amount: worth(accounts),
        months,
        history: (store.cache.get('snapshots') ?? [])
          .filter(snapshot => snapshot.date >= (input.from ?? '0000-01-01') && snapshot.date <= to)
          .map(snapshot => ({
            date: snapshot.date,
            // Only the asker's rows of the household's snapshot, at their share.
            amount: worth(
              accountsFor(snapshot.accounts, currentViewer()).filter(
                row => !byId.has(row.id) || counts(byId.get(row.id), snapshot.date),
              ),
              { ...rates, ...dated?.(snapshot.date) },
            ),
          })),
      };
      const first = [months[0]?.date, data.history[0]?.date].filter(Boolean).sort()[0];
      if (first) ratesOn(first); // says when the oldest day shown has no rate of its own
      // By id, like every account here: a sharing pack puts its own label there, so a name left out stays out.
      const without = ids => [...new Set(ids)].map(id => `account ${id}`).join(', ');
      for (const [why, reason] of [
        ['noRate', 'no exchange rate'],
        ['noBalance', 'no balance known'],
      ]) {
        const partial = shown.filter(row => row[why].length);
        if (partial.length) {
          const some = partial.length < shown.length ? ' for some months' : '';
          const ids = without(partial.flatMap(row => row[why]));
          unknown.push(`Monthly net worth is unknown${some}: ${reason} for ${ids}.`);
        }
        const before = shown[0]?.before?.[why] ?? [];
        if (before.length) {
          const ids = without(before);
          unknown.push(`The change in ${shown[0].month} is unknown: the month before has ${reason} for ${ids}.`);
        }
      }
      if (!months.length) {
        unknown.push('No net-worth history for this period.');
      } else if (!data.history.length) {
        unknown.push('No saved daily net-worth snapshots for this period; the months are what the Overview reports.');
      }
      if (!accounts.length) {
        data.amount = null;
        unknown.push('No accounts recorded.');
      }
      return data;
    },
    holdings({ currency, accounts, rates, unknown, money, total }) {
      const items = [];
      for (const account of accounts.filter(account => ['Investments', 'Crypto'].includes(account.kind))) {
        const details = analytics.fundingHistory(account);
        if (!details) {
          unknown.push(`Holdings unavailable for account ${account.id}.`);
          continue;
        }
        for (const holding of holdings(details, { currency: account.currency, rates, scope: account.id })) {
          const share = amount => (amount === null ? null : money(owned(account, amount), account.currency));
          const value = share(holding.value);
          const paid = share(holding.invested);
          // One standing at what was paid has no price, so no gain either: unknown, never zero.
          const gain = holding.atCost ? null : share(holding.pnl);
          items.push({
            accountId: account.id,
            name: holding.name,
            symbol: holding.symbol ?? null,
            assetClass: holding.assetClass,
            value,
            quantity: holding.quantity ?? null,
            paid,
            gain,
            gainPercent:
              gain !== null && Number(paid) > 0 ? Number(((Number(gain) / Number(paid)) * 100).toFixed(1)) : null,
            currency,
            // What the value rests on: a price, only what was paid (no price since the buy), or both across lots.
            basis: value === null ? null : holding.costOnly ? 'cost' : holding.atCost ? 'mixed' : 'price',
            costSince: holding.costSince ?? null,
          });
          if (value === null) {
            unknown.push(`Holding value unavailable for account ${account.id}.`);
          } else if (holding.atCost) {
            unknown.push(
              `Current value unknown for ${holding.symbol || holding.name} in account ${account.id}: ${
                holding.costOnly ? 'counted' : 'partly counted'
              } at what was paid, with no price since ${holding.costSince ?? 'the buy'}.`,
            );
          }
        }
      }
      // Largest first, so a list cut short loses the least; one with no known value goes last.
      items.sort((a, b) => Number(b.value ?? -1) - Number(a.value ?? -1));
      const knownTotal = total(items.map(item => item.value).filter(value => value !== null));
      return {
        knownTotal,
        holdings: items.map(item => ({
          ...item,
          allocationPercent:
            item.value !== null && Number(knownTotal) > 0 ? (Number(item.value) / Number(knownTotal)) * 100 : null,
        })),
      };
    },
    transactions({ input, currency, all, unknown, money }) {
      // Never an empty list of accounts: that would mean no filter at all.
      const shown = all.filter(account => account.status !== 'hidden').map(account => account.id);
      const filter = {
        from: input.from,
        to: input.to,
        query: input.text,
        category: input.category,
        accountIds: shown.length ? shown : [''],
      };
      const limit = input.limit ?? 100;
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([filter, currency, limit]))
        .digest('hex');
      let offset = 0;
      if (input.cursor !== undefined) {
        try {
          const decoded = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'));
          if (!Number.isSafeInteger(decoded.offset) || decoded.offset < 1 || decoded.fingerprint !== fingerprint) {
            throw Error();
          }
          offset = decoded.offset;
        } catch {
          throw fail('Invalid cursor.');
        }
      }
      const count = store.transactions.count(filter);
      return {
        total: count,
        limit,
        nextCursor:
          offset + limit < count
            ? Buffer.from(JSON.stringify({ offset: offset + limit, fingerprint })).toString('base64url')
            : null,
        rows: store.transactions.query(filter, { limit, offset }).map(row => {
          const account = all.find(account => account.id === row.accountId);
          if (!account) unknown.push('A transaction has no known account currency.');
          return {
            id: row.id,
            accountId: row.accountId,
            date: row.date,
            description: row.description,
            kind: row.kind,
            category: row.category,
            amount: row.amount,
            currency: account?.currency ?? null,
            reportingValue: account ? money(row.amount, account.currency) : null,
            pending: !settled(row),
          };
        }),
      };
    },
    spending({ from, to, currency, all, rates, unknown, money }) {
      const rows = store.transactions.inRange({ from, to });
      const purchaseOf = id => store.transactions.get(id);
      // Spending per category in minor units; null where a row has no exchange rate.
      const sum = (list, convert) => {
        const categories = new Map();
        for (const row of list) {
          if (row.kind !== 'Expense' && !row.refundOf) continue;
          const account = all.find(account => account.id === row.accountId);
          if (!account) unknown.push('Some spending could not be converted.');
          const parts = row.refundOf ? [{ category: row.category, amount: row.amount }] : spendingParts(row);
          // Converted once, then shared out over the parts.
          const inMinor = amount => {
            const value = account ? convert(amount, account.currency) : null;
            return value === null ? null : convertMinor(value, currency, currency);
          };
          const whole = inMinor(row.amount);
          const values =
            whole === null
              ? parts.map(() => null)
              : shareOut(whole, parts, currencies[account.currency], p => inMinor(p.amount));
          for (const [i, part] of parts.entries()) {
            const prior = categories.has(part.category) ? categories.get(part.category) : 0n;
            categories.set(
              part.category,
              prior === null || values[i] === null ? null : prior + values[i] * (row.refundOf ? -1n : 1n),
            );
          }
        }
        return categories;
      };
      const booked = sum(ownedTransactions(rows, all, purchaseOf), (amount, source) => {
        const value = money(amount, source);
        if (value === null) unknown.push('Some spending could not be converted.');
        return value;
      });
      // Pending spending beside each category, never in its amount: unknown (null) without an exchange rate.
      const pending = sum(pendingTransactions(rows, all, purchaseOf), (amount, source) => {
        try {
          return limitAmount(convertMinor(String(amount), source, currency, rates), currency);
        } catch {
          return null;
        }
      });
      const amount = value => (value === null ? null : limitAmount(value, currency));
      return {
        from,
        to,
        categories: [...booked].map(([category, value]) => ({ category, amount: amount(value), currency })),
        pending: [...pending].map(([category, value]) => ({ category, amount: amount(value), currency })),
        exchangeRates: 'cached latest',
      };
    },
    budgets({ input, currency, all, rates, unknown, money, decimal }) {
      const status = budgets.status({ month: input.month, currency, rates });
      const saved = store.cache.get('budgets');
      const missingLimit = saved && money('0', saved.currency) === null;
      if (missingLimit) unknown.push('Budget limits could not be converted; the total limit is unknown.');
      const missing = ownedTransactions(store.transactions.all(), all).some(row => {
        if (row.kind !== 'Expense' && !row.refundOf) return false;
        const account = all.find(account => account.id === row.accountId);
        return !account || money(row.amount, account.currency) === null;
      });
      if (missing) unknown.push('Budget spending or rollover has missing exchange rates; totals are unknown.');
      return {
        month: status.month,
        model: status.model,
        limit: missingLimit ? null : decimal(status.limit),
        spent: missing ? null : decimal(status.spent),
        unbudgeted: missing ? null : decimal(status.unbudgeted),
        items: status.items.map(item => ({
          category: item.category,
          limit: decimal(item.limit),
          spent: missing ? null : decimal(item.spent),
          left: missing ? null : decimal(item.left),
          state: missing ? 'unknown' : item.state,
          // Pending spending this month beside `spent`, never in it; null when unknown.
          pending: decimal(item.pending),
        })),
      };
    },
    upcoming_bills({ currency, today, all, rates, unknown, money, decimal }) {
      const upcoming = recurring.current({
        transactions: ownedTransactions(store.transactions.all(), all),
        accounts: all,
        currency,
        rates,
        today,
      }).upcoming;
      const missing =
        ownedTransactions(store.transactions.all(), all).some(row => {
          if (row.kind !== 'Expense') return false;
          const account = all.find(account => account.id === row.accountId);
          return !account || money(row.amount, account.currency) === null;
        }) || (recurring.saved().manual ?? []).some(item => money(item.amount, item.currency) === null);
      if (missing) {
        unknown.push(
          'Recurring payment coverage is incomplete: bills without exchange rates may be omitted. Total is unknown.',
        );
      }
      return {
        days: upcoming.days,
        total: missing ? null : decimal(upcoming.total),
        items: upcoming.items.map(item => ({
          name: item.name,
          date: item.date,
          amount: item.amount,
          currency: item.currency,
          reportingValue: decimal(item.value),
          estimated: true,
        })),
      };
    },
    goals({ rates, decimal }) {
      return {
        goals: goals.list({ rates }).goals.map(goal => ({
          id: goal.id,
          name: goal.name,
          currency: goal.currency,
          target: goal.target,
          amount: goal.complete ? decimal(goal.amount, goal.currency) : null,
          remaining: goal.complete ? decimal(goal.left, goal.currency) : null,
          by: goal.date ?? null,
          monthlyNeeded: decimal(goal.monthlyNeeded, goal.currency),
          monthlyAvailable: decimal(goal.monthlyKept, goal.currency),
          status: goal.status,
        })),
      };
    },
    market_signals({ today }) {
      const followed = followedListings(store, analytics, today);
      const view = createSignalWatch(store).overview(followed, today);
      const signals = new Map(view.rows.map(row => [row.symbol, row]));
      const tones = store.cache.get(TONES_KEY) ?? {};
      const side = value =>
        value
          ? {
              side: value.side,
              distancePercent: value.distance,
              since: value.since,
              settledCrossing: value.settled === true,
            }
          : null;
      // Every followed listing with something kept: signals, a current news tone, or both. Signals and news are read
      // apart, so one may be there without the other; what is missing is null, not left out with the rest.
      const listings = followed.flatMap(listing => {
        const row = signals.get(listing.symbol) ?? null;
        const tone = tones[listing.symbol];
        // The week's scored headlines, when there were enough of them and they were read in the last two days.
        const newsTone =
          tone?.lean && tone.date >= addDays(today, -2)
            ? { lean: tone.lean, score: tone.score, headlines: tone.count, date: tone.date }
            : null;
        if (!row && !newsTone) return [];
        return [
          {
            symbol: listing.symbol,
            name: listing.name,
            asOf: row?.asOf ?? null,
            stale: row?.stale ?? null,
            longTerm: side(row?.long),
            shortTerm: side(row?.short),
            belowYearHighPercent: row?.below ?? null,
            fallDepthPercent: row?.depth ?? null,
            // Where the price stands and the last month's move; the app gives no buy or sell verdict of its own.
            lastMonthPercent: row?.month ?? null,
            changedThisWeek: row?.changed ?? [],
            newsTone,
          },
        ];
      });
      // What changed this week first, as in the app; then by name.
      listings.sort(
        (a, b) =>
          Number(b.changedThisWeek.length > 0) - Number(a.changedThisWeek.length > 0) || a.name.localeCompare(b.name),
      );
      return { listings, followed: view.followed, notWorkedOut: view.unread };
    },
    spending_events({ currency, rates, decimal }) {
      return {
        events: events.list({ currency, rates }).events.map(event => ({
          id: event.id,
          name: event.name,
          start: event.start,
          end: event.end,
          status: event.status,
          days: event.days,
          spent: decimal(event.spent, currency),
          perDay: event.perDay === null ? null : decimal(event.perDay, currency),
          usualPerDay: event.usualPerDay === null ? null : decimal(event.usualPerDay, currency),
          categories: event.categories.map(row => ({ category: row.category, amount: decimal(row.amount, currency) })),
          unconverted: event.unconverted,
        })),
      };
    },
    contribution_limits({ rates }) {
      return {
        limits: limits.list({ rates }).limits.map(limit => ({
          id: limit.id,
          name: limit.name,
          currency: limit.currency,
          amount: limit.amount,
          used: limit.used,
          remaining: limit.remaining,
          yearFrom: limit.yearFrom,
          yearTo: limit.yearTo,
          status: limit.remaining === null ? 'unknown' : 'known',
        })),
      };
    },
  };
}
