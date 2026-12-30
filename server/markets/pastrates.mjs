// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Exchange rates of past days, from the ones already kept on this server. Nothing is fetched here (fx.mjs does that).

/**
 * A day's rates: the latest kept on or before it (none are published on weekends). Before a currency's first kept
 * rate, that first one stands in, or with `strict` it has none. Null when no rate is kept for any of `codes`.
 */
export function savedRatesOn(store, codes, { strict = false } = {}) {
  const byCode = Object.fromEntries(codes.map(code => [code, store.rates.of(code)]));
  if (!Object.values(byCode).some(list => list.length)) return null;
  return date => {
    const rates = { EUR: '1' };
    for (const [code, list] of Object.entries(byCode)) {
      let low = 0;
      let high = list.length - 1;
      let found = null;
      while (low <= high) {
        const mid = (low + high) >> 1;
        if (list[mid].date <= date) {
          found = list[mid];
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      const rate = found?.rate ?? (strict ? undefined : list[0]?.rate);
      if (rate !== undefined) rates[code] = rate;
    }
    return rates;
  };
}
