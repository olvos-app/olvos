// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The shapes of the identifiers sources and providers use, in one place.

/** An ISIN's shape: two letters, nine letters or digits, and a check digit (the checksum itself isn't verified). */
export const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;

/** Whether `value` has an ISIN's shape. */
export const isIsin = value => ISIN.test(String(value ?? ''));

/** One listing of a ticker as an answer is kept under: the same ticker elsewhere, or in another currency, is another. */
export const listingKey = ({ symbol, exchange = null, currency = null }) =>
  [symbol, exchange, currency]
    .map(part =>
      String(part ?? '')
        .trim()
        .toUpperCase(),
    )
    .join('|');

/**
 * What tells apart rows that read the same: for each security whose short name (ticker, else name) another listing in
 * the list shares, the fewest known parts that no such listing shares: its exchange, else its ISIN, else both. Nothing
 * for the rest, or when what is known doesn't tell them apart, so nothing is guessed.
 * @param {{ symbol?: string | null, name: string, exchange?: string | null, isin?: string | null }[]} securities
 * @returns {(string | null)[]} one entry per security, in order
 */
export function listingsToTell(securities) {
  const short = s => (s.symbol || s.name || '').trim().toUpperCase();
  // A listing is the security and where it trades: one ISIN on two exchanges is two listings.
  const which = s => `${s.isin ?? ''}|${s.exchange ?? ''}|${s.name ?? ''}`;
  const groups = new Map();
  for (const s of securities) groups.set(short(s), [...(groups.get(short(s)) ?? []), s]);
  const ways = [s => [s.exchange], s => [s.isin], s => [s.exchange, s.isin]];
  return securities.map(s => {
    const others = (groups.get(short(s)) ?? []).filter(o => which(o) !== which(s));
    if (!others.length) return null;
    for (const parts of ways) {
      const mine = parts(s);
      if (mine.some(p => !p)) continue;
      if (others.every(o => parts(o).join('|') !== mine.join('|'))) return mine.join(', ');
    }
    return null;
  });
}
