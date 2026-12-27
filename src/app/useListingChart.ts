// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A listing's price history for one range. An answer is kept with the listing and range it was read for, so a page
// never draws one range's prices under another, or one listing's under the next.
import { useCallback, useEffect, useState } from 'react';

import { getMarketChart, type MarketChart, type MarketRange, onReadsRenewed, peek } from '../lib/api';

type Hints = { exchange?: string | null; currency?: string | null; name?: string | null };

/** Answers kept for this visit, the most recent last: enough for every range of a few listings. */
const KEPT = 24;

export type ListingChart = {
  /** The listing and range asked for, as one word: what belongs to this answer is kept under it. */
  key: string;
  /** The history for exactly this listing and range; null while it is first read, or when it couldn't be. */
  drawn: MarketChart | null;
  /** The listing's newest answer for any range: its name, quote and year don't depend on it. */
  latest: MarketChart | null;
  /** Why the latest read for this listing and range failed. */
  failure: { status: number; message: string } | null;
  retry: () => void;
};

export function useListingChart(symbol: string | null, range: MarketRange, hints: Hints = {}): ListingChart {
  const listing = JSON.stringify([symbol, hints.exchange ?? null, hints.currency ?? null, hints.name ?? null]);
  const key = `${listing} ${range}`;
  // Each answer read in this visit, under its listing and range, so going back to one shows it again at once.
  const [answers, setAnswers] = useState<{ key: string; listing: string; chart: MarketChart }[]>([]);
  const [failed, setFailed] = useState<{ key: string; status: number; message: string } | null>(null);
  const [asked, setAsked] = useState({ key, again: 0 });
  const again = asked.key === key ? asked.again : 0;
  const keep = (chart: MarketChart) =>
    setAnswers(kept => [...kept.filter(a => a.key !== key), { key, listing, chart }].slice(-KEPT));
  useEffect(() => {
    if (!symbol) return;
    let live = true;
    // A retry leaves what it says until it has an answer; another question starts without one.
    setFailed(known => (known?.key === key ? known : null));
    // Asked again by the person: the server asks past a miss it saved.
    getMarketChart(symbol, range, again ? { ...hints, retry: true } : hints)
      .then(chart => {
        if (!live) return;
        keep(chart);
        setFailed(null);
      })
      .catch((e: Error & { status?: number }) => {
        if (live) setFailed({ key, status: e.status ?? 0, message: e.message });
      });
    return () => {
      live = false;
    };
  }, [key, again]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is the symbol, the range and the hints
  // An answer shown from memory and renewed behind it is drawn as soon as it is in.
  useEffect(
    () =>
      onReadsRenewed(() => {
        const chart = symbol ? peek<MarketChart>('markets/chart', { symbol, range, ...hints }) : undefined;
        if (chart) keep(chart);
      }),
    [key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const retry = useCallback(() => setAsked(now => ({ key, again: (now.key === key ? now.again : 0) + 1 })), [key]);
  const kept = symbol ? peek<MarketChart>('markets/chart', { symbol, range, ...hints }) : undefined;
  const drawn = answers.find(a => a.key === key)?.chart ?? kept ?? null;
  // The quote is the newest of this listing's answers: going back to a range read earlier never shows an older price.
  const latest = [...answers.filter(a => a.listing === listing).map(a => a.chart)].reduce<MarketChart | null>(
    (best, chart) => (best && !newer(chart, best) ? best : chart),
    drawn,
  );
  return {
    key,
    drawn,
    latest,
    failure: failed?.key === key ? failed : null,
    retry,
  };
}

/** Whether `a` has a later price than `b`: by the price's own time when both say it, else by when each was read. */
function newer(a: MarketChart, b: MarketChart) {
  const time = (c: MarketChart, own: boolean) => Date.parse((own ? c.at : null) ?? c.fetchedAt) || 0;
  const own = Boolean(a.at && b.at);
  return time(a, own) > time(b, own);
}
