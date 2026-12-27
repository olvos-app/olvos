// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A month against a usual one: what was kept, and the difference split into what came in, regular spending and
// one-off payments. The parts add up to the difference; anything unknown leaves the split unknown, never partial.

const cents = n => Math.round(n * 100) / 100;
const known = figures => figures && Number.isFinite(figures.income) && Number.isFinite(figures.spending);

/**
 * @param {{ all: {income:number, spending:number}, regular: {income:number, spending:number},
 *   usual: {income:number, spending:number} | null }} month `all` counts every settled row, `regular` leaves one-offs
 *   out, `usual` is the average regular month before it (null without enough history or with a missing rate)
 */
export function keptSplit({ all, regular, usual }) {
  if (!known(all)) return null;
  const kept = cents(all.income - all.spending);
  if (!known(regular) || !known(usual)) return { kept, usual: null, difference: null, parts: null };
  const usualKept = cents(usual.income - usual.spending);
  const income = cents(regular.income - usual.income);
  const spending = cents(usual.spending - regular.spending);
  // What the one-offs did to the month, whichever way they went: the rest of the difference, so the parts add up.
  const difference = cents(kept - usualKept);
  const oneOffs = cents(difference - income - spending);
  return { kept, usual: usualKept, difference, parts: { income, spending, oneOffs } };
}

/** The average of whole months' figures, or null when any of them is unknown or there are too few. */
export function usualOf(months, { needed = 3 } = {}) {
  if (months.length < needed || months.some(m => !known(m) || !(m.count > 0))) return null;
  const sum = key => months.reduce((total, m) => total + m[key], 0);
  return { income: cents(sum('income') / months.length), spending: cents(sum('spending') / months.length) };
}
