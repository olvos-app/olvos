// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// News adapters for keyed providers: a symbol in (nothing else is sent), headlines out with `tone` from -1 to 1 or
// null. Errors never include the key. A new source also needs a PROVIDERS entry with `news: true`.

import { DAY } from '../../shared/core/period.mjs';
import { getJSON } from '../lib/http.mjs';

const MAX_BODY = 600_000;
const MAX_ITEMS = 12;

const clean = (value, max) =>
  typeof value === 'string'
    ? value
        .replace(/\p{Cc}/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
const link = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 600 ? url.href : null;
  } catch {
    return null;
  }
};
const tone = value =>
  typeof value === 'number' && Number.isFinite(value) && value >= -1 && value <= 1
    ? Math.round(value * 100) / 100
    : null;

/** One headline, checked: a title, an https link and a time in the last two months or the next day, or nothing. */
export function headline({ title, publisher, url, at, tone: score = null }, now) {
  const time = typeof at === 'number' ? at : Date.parse(at ?? '');
  const href = link(url);
  const text = clean(title, 240);
  if (!text || !href || !Number.isFinite(time) || time > now + DAY || time < now - 62 * DAY) return [];
  return [
    {
      title: text,
      publisher: clean(publisher, 80) || null,
      link: href,
      at: new Date(time).toISOString(),
      tone: tone(score),
    },
  ];
}

// A bare symbol is a US listing; these two know other markets by their own codes, which aren't guessed here.
const usOnly = symbol => (/^[A-Z][A-Z0-9-]{0,9}$/.test(symbol) ? symbol : null);

export const NEWS_ADAPTERS = {
  /**
   * Headlines tagged with the listing, with the provider's sentiment. The key travels in the address. No `limit` is
   * sent: one above the plan's could be refused.
   */
  async marketaux({ symbol, apiKey, fetchImpl, now }) {
    const query = new URLSearchParams({ symbols: symbol, filter_entities: 'true', language: 'en', api_token: apiKey });
    const body = await getJSON(fetchImpl, `https://api.marketaux.com/v1/news/all?${query}`, { limit: MAX_BODY });
    if (!Array.isArray(body?.data)) return [];
    return body.data
      .flatMap(item => {
        const entity = Array.isArray(item?.entities)
          ? item.entities.find(e => String(e?.symbol ?? '').toUpperCase() === symbol)
          : null;
        // Only stories the provider itself ties to this listing.
        if (!entity) return [];
        return headline(
          {
            title: item.title,
            publisher: item.source,
            url: item.url,
            at: item.published_at,
            tone: entity.sentiment_score,
          },
          now,
        );
      })
      .slice(0, MAX_ITEMS);
  },

  /** Company news for US listings over the last week. No sentiment on its free plan. */
  async finnhub({ symbol, apiKey, fetchImpl, now }) {
    const listing = usOnly(symbol);
    if (!listing) return [];
    const day = time => new Date(time).toISOString().slice(0, 10);
    const query = new URLSearchParams({ symbol: listing, from: day(now - 7 * DAY), to: day(now) });
    const body = await getJSON(fetchImpl, `https://finnhub.io/api/v1/company-news?${query}`, {
      headers: { 'X-Finnhub-Token': apiKey },
      limit: MAX_BODY,
    });
    if (!Array.isArray(body)) return [];
    return body
      .flatMap(item =>
        headline(
          { title: item?.headline, publisher: item?.source, url: item?.url, at: Number(item?.datetime) * 1000 },
          now,
        ),
      )
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, MAX_ITEMS);
  },
};
