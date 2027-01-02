// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly records of what everything was worth, kept as taken so later source changes can't rewrite the past. Earlier
// months are rebuilt from history only where every account is known, and marked as such.
import { countedOn, counts } from '../../shared/accounts/accountstatus.mjs';
import { changePart } from '../../shared/accounts/networthbridge.mjs';
import { monthlyRows } from '../../shared/accounts/snapshots.mjs';
import { history, knownValueOn } from '../../shared/accounts/valuations.mjs';
import { reportMinor } from '../../shared/core/currency.mjs';
import { currencies, metrics, owned } from '../../shared/core/domain.mjs';
import { accountsFor } from '../../shared/core/ownership.mjs';
import { localDate, monthEnd, shiftMonth } from '../../shared/core/period.mjs';
import { currentViewer } from '../access/viewer.mjs';
import { isRecords, kept, putQuietly } from '../lib/kept.mjs';

const KEY = kept('snapshots', 'snapshots', v => isRecords(v, 'month') && v.every(s => isRecords(s.accounts)));
const MAX = 600;
const EARLIEST = '2000-01-01';

export function createSnapshots(store, seriesOf) {
  const saved = () => store.cache.get(KEY) ?? [];

  // A snapshot is the household's, whoever's request takes it: every account, with who owns it. Each reader then sees
  // only their accounts in it, at their share (shared/core/ownership.mjs).
  function standing(today) {
    const { accounts: all, demo } = store.allAccounts();
    const accounts = countedOn(all, today); // as it stands today: hidden and closed accounts aren't in it
    if (demo || !accounts.length) return null;
    return {
      month: today.slice(0, 7),
      date: today,
      accounts: accounts.map(
        ({ id, name, kind, currency, amount, fx, share, owners, overdraftOf, balanceBasis, balanceUnknown }) => ({
          id,
          name,
          kind,
          currency,
          amount,
          fx,
          ...(share ? { share } : {}),
          ...(owners ? { owners } : {}),
          ...(overdraftOf ? { overdraftOf } : {}),
          // What the balance counted (booked, or available with holds): growth across a change is unknown.
          ...(balanceBasis ? { balanceBasis } : {}),
          // No balance known yet: out of the month's net worth, and growth into the month it becomes known is unknown.
          ...(balanceUnknown ? { balanceUnknown } : {}),
        }),
      ),
    };
  }
  /** Every month's snapshot, the running month's taken now rather than when it was last saved. */
  const withToday = entry =>
    entry
      ? [...saved().filter(s => s.month !== entry.month), entry].sort((a, b) => a.month.localeCompare(b.month))
      : saved();
  function capture(today = localDate()) {
    const entry = standing(today);
    if (!entry) return;
    putQuietly(store, KEY, withToday(entry).slice(-MAX));
  }

  /** What each account was worth at a month's end, or null when a connected one isn't known yet. */
  function rebuilt(month, accounts, series, firstPayment) {
    const end = monthEnd(month);
    const rows = [];
    for (const account of accounts) {
      if (!counts(account, end)) continue; // hidden, or already closed by then
      const points = series[account.id];
      if (!account.source) {
        // Before its first recorded value, with no payment to show it existed, it wasn't there yet: it is left out,
        // never its later value held back in time.
        const first = history(account)[0]?.date;
        const paid = firstPayment.get(account.id);
        if (first && first > end && !(paid && paid <= end)) continue;
        // An account whose balance became unknown keeps its known past: before that day it counts as it was.
        const { balanceUnknown: _unknown, ...known } = account;
        const amount = knownValueOn(account, end);
        // Unknown that month (even if known since): out of its net worth, and growth across it unknown.
        rows.push(amount === null ? { ...account, balanceUnknown: true } : { ...known, amount });
      } else {
        const point = points?.findLast(p => p.date <= end);
        if (!point) return null;
        // Rebuilt from saved closes: what each counted (booked or available) isn't known.
        const { balanceBasis: _basis, ...unknownBasis } = account;
        rows.push({ ...unknownBasis, amount: point.total });
      }
    }
    return rows;
  }

  return {
    capture,
    /**
     * `record: false` answers the same without saving today's snapshot (the assistant's tools only read). `detail` adds
     * to each month what its parts came to, whether every account is in it, and the ids of those left out: no rate that day, or no balance known.
     */
    months({ currency = 'EUR', rates = null, ratesOn, today = localDate(), record = true, detail = false }) {
      if (record) capture(today);
      const meta = store.accounts();
      const transactions = store.transactions.all();
      if (!meta.accounts.length) return { currency, rows: [], unknown: [] };
      const series = seriesOf({ from: EARLIEST, to: today });
      const scale = 10 ** currencies[currency];
      // An account in a currency with no exchange rate that day is left out and named, never guessed; the others
      // still make a month. `rateless` collects them for this answer.
      const rateless = new Map();
      const worth = (rows, date) => {
        const dated = ratesOn ? { ...rates, ...ratesOn(date) } : rates;
        let netWorth = 0;
        const parts = {};
        const without = new Set();
        for (const account of rows) {
          if (account.balanceUnknown) continue;
          let value;
          try {
            value = Number(reportMinor(owned(account), account, { currency, rates: dated })) / scale;
          } catch (error) {
            if (!/^Exchange rates are unavailable/.test(error.message)) throw error;
            without.add(account.id);
            rateless.set(account.id, account.name);
            continue;
          }
          const signed = account.kind === 'Debt' ? -value : value;
          netWorth += signed;
          const part = changePart(account);
          parts[part] = (parts[part] ?? 0) + signed;
        }
        return { netWorth, parts, without };
      };
      const snapshots = record ? saved() : withToday(standing(today));
      const kept = new Map(snapshots.map(s => [s.month, s]));
      const firstPayment = new Map(); // each account's first payment
      const lastInMonth = new Map(); // each month's last payment day
      for (const t of transactions) {
        if (!firstPayment.has(t.accountId) || t.date < firstPayment.get(t.accountId)) {
          firstPayment.set(t.accountId, t.date);
        }
        const m = t.date.slice(0, 7);
        if (!lastInMonth.has(m) || t.date > lastInMonth.get(m)) lastInMonth.set(m, t.date);
      }
      const byId = new Map(meta.accounts.map(a => [a.id, a]));
      const dates = [
        ...Object.values(series)
          .flat()
          .map(p => p.date),
        ...transactions.map(t => t.date),
        ...meta.accounts.flatMap(a => a.valuations?.map(v => v.date) ?? []),
      ];
      let month = ([...dates, ...snapshots.map(s => `${s.month}-01`)].sort()[0] ?? today).slice(0, 7);
      const last = today.slice(0, 7);
      // A value from long ago is kept with its account; the months are worked out for as long as they are saved.
      const first = shiftMonth(last, -MAX);
      if (month < first) month = first;
      const months = [];
      let bases = null; // each account's balance basis in the month before
      let partialBefore = false; // the month before was taken before its end
      let withoutBefore = false; // the month before left an account out for want of a rate
      for (; month <= last; month = shiftMonth(month, 1)) {
        const snapshot = kept.get(month);
        // A snapshot keeps what it saw, except an account hidden since, or closed on an earlier date than the snapshot.
        // Each reader sees their own rows of a snapshot (an account since removed counts for whoever owned it).
        const rows = snapshot
          ? accountsFor(snapshot.accounts, currentViewer()).filter(
              row => !byId.has(row.id) || counts(byId.get(row.id), snapshot.date),
            )
          : rebuilt(month, meta.accounts, series, firstPayment);
        const valued = rows && worth(rows, snapshot?.date ?? monthEnd(month));
        if (!valued) {
          months.length = 0; // a gap: growth across it would be wrong, so only what follows counts
          bases = null;
          partialBefore = false;
          withoutBefore = false;
          continue;
        }
        const { netWorth, parts, without } = valued;
        const counted = metrics({ ...meta, transactions }, month, { currency, rates, ratesOn, leaveOut: true });
        const { income, spending } = counted;
        // Known only from the rows the figures count: settled, on accounts that count that day, all converted.
        const tracked = counted.transactions.length > 0 && !counted.unconverted;
        // A balance that counted holds one month and only booked movements the next (or the other way) moved for no
        // reason anyone spent or earned: that month's growth is unknown.
        // A balance unknown one month and known the next moved for no reason either: the same.
        // So is one left out for want of a rate one month and counted the next.
        const now = new Map(
          rows.map(row => [
            row.id,
            row.balanceUnknown ? 'unknown' : without.has(row.id) ? 'no rate' : (row.balanceBasis ?? null),
          ]),
        );
        // An account that joins the total brings what it holds, and one that leaves takes it away, which nobody saved,
        // earned or spent that month: unknown too.
        // So is a month whose snapshot came before some of its payments (the server was off at the turn), and the month
        // measured from it.
        const partial = Boolean(snapshot && month !== last && (lastInMonth.get(month) ?? '') > snapshot.date);
        // A month with an account left out for want of a rate can't say how it changed: money moved into that account
        // would read as a loss.
        const whole = !without.size && !withoutBefore;
        withoutBefore = without.size > 0;
        const comparable =
          whole &&
          (!bases ||
            (!partial &&
              !partialBefore &&
              bases.size === now.size &&
              [...now].every(([id, basis]) => bases.has(id) && bases.get(id) === basis)));
        bases = now;
        partialBefore = partial;
        months.push({
          month,
          date: snapshot?.date ?? monthEnd(month),
          netWorth,
          ...(detail
            ? {
                parts,
                whole: !without.size && !rows.some(row => row.balanceUnknown),
                noRate: [...without],
                noBalance: rows.filter(row => row.balanceUnknown).map(row => row.id),
              }
            : {}),
          comparable,
          saved: tracked ? income - spending : null,
          rebuilt: !snapshot,
          running: month === last,
        });
      }
      // Why history starts where it does: these have no past values to rebuild from.
      const unknown = meta.accounts
        .filter(a => a.source && a.status !== 'hidden' && !series[a.id]?.length)
        .map(a => a.name);
      return {
        currency,
        rows: monthlyRows(months),
        unknown,
        ...(rateless.size ? { noRate: [...rateless.values()] } : {}),
      };
    },
  };
}
