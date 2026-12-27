// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a list of recorded changes adds up to: counts of each kind, and how net worth moved, split into the money
// changing and Olvos learning more.

/** Kinds that move net worth because the money moved; the rest of a value's change is Olvos learning more. */
const MONEY = new Set(['updated']);

/**
 * One account's move in the reporting currency, as net worth counts it (a debt's growth lowers it). Unknown (null) when
 * either side has no amount or no exchange rate; rows alone move nothing. Each side counts in the currency and kind it
 * had.
 * @param {{ kind: string, accountKind: string, currency: string, before: any, after: any }} entry
 * @param {(amount: string, currency: string) => number | null} convert
 */
export function moveOf(entry, convert) {
  if (entry.kind === 'rows') return 0;
  const side = state => {
    if (!state) return 0;
    if (state.amount === null) return null;
    const worth = convert(state.amount, state.currency ?? entry.currency);
    return worth !== null && (state.accountKind ?? entry.accountKind) === 'Debt' ? -worth : worth;
  };
  const was = side(entry.before);
  const now = side(entry.after);
  if (was === null || now === null) return null;
  return now - was;
}

/**
 * Counts and moves across changes. `money` and `learned` are null when any part of them is unknown, so a partial sum is
 * never shown as the whole.
 * @param {Array<{ accounts: any[] }>} changes
 * @param {(amount: string, currency: string) => number | null} convert
 */
export function summarize(changes, convert) {
  const counts = { recent: 0, history: 0, removedRows: 0, added: 0, removed: 0, updated: 0, corrected: 0 };
  let money = 0;
  let learned = 0;
  for (const change of changes) {
    for (const entry of change.accounts) {
      counts.recent += entry.rows?.recent ?? 0;
      counts.history += entry.rows?.history ?? 0;
      counts.removedRows += entry.rows?.removed ?? 0;
      if (entry.kind in counts) counts[entry.kind]++;
      const move = moveOf(entry, convert);
      if (MONEY.has(entry.kind)) money = money === null || move === null ? null : money + move;
      else learned = learned === null || move === null ? null : learned + move;
    }
  }
  return { counts, money, learned };
}
