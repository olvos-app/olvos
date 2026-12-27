// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Which holdings drove a period's result. Sources mostly report only today's value, so a gain is known or counted as
// unknown, never estimated.
import { localDate } from '../core/period.mjs';
const add = (groups, key, name, part, value) => {
  const group = groups.get(key) ?? { key, name, realized: 0, income: 0, open: 0, total: 0 };
  group[part] += value;
  group.total += value;
  groups.set(key, group);
};

/**
 * `positions` and `trades` carry `value`-style amounts already in the reporting currency.
 * `priceChange(position)` returns the gain in the period from daily prices (since the purchase, for one bought in it), or
 * null when they aren't known.
 */
export function contributions({
  positions = [],
  trades = [],
  income = [],
  from,
  to,
  today = localDate(),
  priceChange = () => null,
  top = 8,
}) {
  const groups = new Map();
  const inPeriod = date => (!from || date >= from) && (!to || date <= to);
  const keyOf = x => x.symbol || x.name || 'Other';
  for (const t of trades) {
    if (t.closedAt && inPeriod(t.closedAt.slice(0, 10)) && t.pnl !== null) {
      add(groups, keyOf(t), t.name || t.symbol, 'realized', t.pnl);
    }
  }
  for (const d of income) {
    if (inPeriod(d.date)) add(groups, keyOf(d), d.name || d.symbol || 'Not tied to a holding', 'income', d.amount);
  }
  let unknown = 0;
  for (const p of positions) {
    if (p.pnl === null) {
      unknown++;
      continue;
    }
    const opened = p.openedAt?.slice(0, 10);
    if (to && opened > to) continue; // not held yet in this period
    // A source's gain is as of today, so it only answers for a period that runs to today.
    const whole = (!to || to >= today) && (!from || (opened && opened >= from));
    const gain = whole ? p.pnl : priceChange(p);
    if (gain === null) unknown++;
    else add(groups, keyOf(p), p.name || p.symbol, 'open', gain);
  }
  const all = [...groups.values()]
    .filter(g => Math.abs(g.total) >= 0.005)
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  const rest = all.slice(top);
  return {
    items: all.slice(0, top),
    others: { count: rest.length, total: rest.reduce((s, g) => s + g.total, 0) },
    total: all.reduce((s, g) => s + g.total, 0),
    unknown,
  };
}
