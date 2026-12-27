// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The indexes and funds to compare with (Settings keep the choice as olvos-benchmark), shared by Performance and
// After you sold.

export const BENCHMARKS = [
  { value: 'URTH', label: 'MSCI World' },
  { value: 'VWRA', label: 'FTSE All-World' },
  { value: 'SPY', label: 'S&P 500' },
  { value: 'QQQ', label: 'Nasdaq 100' },
];
/** A saved choice: a built-in symbol, or any ticker with the currency it trades in ("VWCE.DE:EUR"). */
export const parseBenchmark = (value: string) => {
  const [symbol, currency = 'USD'] = value.split(':');
  return { symbol, currency };
};
/** What to call the chosen benchmark: its name when built in, else its ticker. */
export const benchmarkName = (value: string) =>
  BENCHMARKS.find(b => b.value === value)?.label ?? parseBenchmark(value).symbol;
