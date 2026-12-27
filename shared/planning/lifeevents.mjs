// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Life events in the retirement plan's terms: costs by age and paused years. Past years are already in the balances,
// so they are left out.

/**
 * Each month's cost and pause over the next `months` months from next month. Events are kept by year, so a one-off
 * lands in the first month of its year in the window.
 */
export function lifeEventsByMonth(lifeEvents, { today, months = 12, convert }) {
  const costs = Array(months).fill(0);
  const paused = Array(months).fill(false);
  const names = new Set();
  const start = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const yearAt = i => {
    const d = new Date(start);
    d.setUTCMonth(d.getUTCMonth() + i + 1);
    return d.getUTCFullYear();
  };
  for (const e of lifeEvents ?? []) {
    const last = e.year + (e.kind === 'once' ? 0 : e.years - 1);
    const inside = Array.from({ length: months }, (_, i) => i).filter(i => yearAt(i) >= e.year && yearAt(i) <= last);
    if (!inside.length) continue;
    if (e.kind === 'pause') {
      inside.forEach(i => (paused[i] = true));
      names.add(e.name);
      continue;
    }
    const amount = convert(e.amount, e.currency);
    if (amount === null || !(amount > 0)) continue;
    if (e.kind === 'once') costs[inside[0]] += amount;
    else inside.forEach(i => (costs[i] += amount));
    names.add(e.name);
  }
  return { costs, paused, names: [...names] };
}

/** `convert(amount, currency)` gives today's money in the plan's currency, or null. Returns `events` and `pauses`. */
export function lifeEventsForPlan(lifeEvents, { age, thisYear, convert }) {
  const events = [];
  const pauses = [];
  for (const e of lifeEvents ?? []) {
    for (let i = 0; i < (e.kind === 'once' ? 1 : e.years); i++) {
      const year = e.year + i;
      if (year < thisYear) continue;
      const at = age + (year - thisYear);
      if (e.kind === 'pause') {
        pauses.push(at);
      } else {
        const amount = convert(e.amount, e.currency);
        if (amount === null || !(amount > 0)) continue;
        events.push({ name: e.name, age: at, cost: e.kind === 'monthly' ? amount * 12 : amount });
      }
    }
  }
  return { events, pauses: [...new Set(pauses)].sort((a, b) => a - b) };
}
