// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Next results and dividend dates for held listings, soonest first, from public facts kept a day; unfixed dates
// show as a range.
import '../../i18n/text/markets';

import { CalendarDays, Coins, FileBarChart } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { addDays, localDate } from '../../../shared/core/period.mjs';
import { useRead } from '../../app/useRead';
import { getMarketCalendar, type MarketEvent, peek } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { DEMO } from '../../lib/server';
import { Held } from '../ui/Held';
import { LoadState } from '../ui/LoadState';
import { useLastRows } from '../ui/Steady';
import { Card } from '../ui/ui';

const HORIZON_DAYS = 90;
const FIRST = 6; // lines shown before Show all

export function HeldCalendar({
  listings,
  reading,
  onOpen,
}: {
  /** Which listings are held is still being read. */
  reading: boolean;
  /** The held listings as the price service names them, with the holding's own symbol and name. */
  listings: { listing: string; symbol: string; name: string }[];
  /** Opens the listing's page. */
  onOpen: (listing: string) => void;
}) {
  const { t } = useTranslation('markets');
  const { t: tc } = useTranslation();
  const key = listings.map(l => l.listing).join(',');
  const [all, setAll] = useState(false);
  const read = useRead(
    () => (key ? getMarketCalendar(key.split(',')).then(result => result.events) : Promise.resolve([])),
    [key],
    () => peek<{ events: MarketEvent[] }>('markets/calendar', { symbols: key.split(',') })?.events ?? null,
  );
  const events = read.data;
  const today = localDate();
  const until = addDays(today, HORIZON_DAYS);
  const upcoming = (events ?? [])
    .filter(e => (e.to ?? e.date) >= today && e.date <= until)
    .sort((a, b) => a.date.localeCompare(b.date));
  const holdingOf = (listing: string) => listings.find(l => l.listing === listing);
  // One line per day and kind of date, with the holdings it concerns; the soonest few first.
  const groups: { key: string; kind: MarketEvent['kind']; date: string; to: string | null; listings: string[] }[] = [];
  for (const e of upcoming) {
    const key = `${e.date}|${e.to ?? ''}|${e.kind}`;
    const group = groups.find(g => g.key === key);
    if (group) group.listings.push(e.listing);
    else groups.push({ key, kind: e.kind, date: e.date, to: e.to, listings: [e.listing] });
  }
  const known = !reading && events !== null;
  const last = useLastRows('markets-dates', known ? groups.length : null, FIRST);
  if (!listings.length && !reading) return null;
  const shown = all ? groups : groups.slice(0, FIRST);
  return (
    <Card title={t('calendar.title')} notes={[DEMO ? t('demo') : t('calendar.subtitle', { days: HORIZON_DAYS })]}>
      {!reading && read.failed && events === null ? (
        <LoadState label={t('calendar.title')} error={tc('errors.failed')} retry={read.retry} />
      ) : reading || events === null ? (
        <Held label={t('calendar.title')}>
          <ol className="held-calendar">
            {Array.from({ length: Math.min(last, FIRST) }, (_, i) => (
              <li key={i} className="held-event">
                <span className="held-event-date">
                  <strong>…</strong>
                </span>
                <span className="held-event-icon" />
                <span className="held-event-text">
                  <strong>…</strong>
                  <span className="held-event-listings">
                    <span className="chip">…</span>
                  </span>
                </span>
              </li>
            ))}
          </ol>
          {last > FIRST && <span className="text-button">…</span>}
        </Held>
      ) : groups.length ? (
        <>
          <ol className="held-calendar">
            {shown.map(g => {
              const Icon = g.kind === 'results' ? FileBarChart : g.kind === 'exDividend' ? CalendarDays : Coins;
              return (
                <li key={g.key} className="held-event">
                  <span className="held-event-date">
                    <strong>{shortDate(g.date)}</strong>
                    {g.to && g.to !== g.date && (
                      <small className="muted">{t('calendar.until', { date: shortDate(g.to) })}</small>
                    )}
                  </span>
                  <span className="held-event-icon" aria-hidden="true">
                    <Icon size={15} />
                  </span>
                  <span className="held-event-text">
                    <strong>{t(`calendar.kind.${g.kind}`)}</strong>
                    <span className="held-event-listings">
                      {g.listings.map(listing => {
                        const holding = holdingOf(listing);
                        return (
                          <button key={listing} className="chip" title={holding?.name} onClick={() => onOpen(listing)}>
                            {holding?.symbol ?? listing}
                          </button>
                        );
                      })}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
          {groups.length > FIRST && (
            <button className="text-button" onClick={() => setAll(!all)}>
              {all ? t('calendar.fewer') : t('calendar.all', { count: groups.length })}
            </button>
          )}
        </>
      ) : (
        <p className="muted">{t('calendar.none', { days: HORIZON_DAYS })}</p>
      )}
    </Card>
  );
}
