// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Headlines as a list to scan, a few at a time. A tone mark is also said in words to screen readers and on hover.
import '../../i18n/text/markets';

import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MarketDetails } from '../../lib/api';
import { wordsLocale } from '../../lib/listText';
import { serverUrl } from '../../lib/server';
import { Avatar, useLogoSource } from '../identity/Avatar';
import { Button } from '../ui/primitives/button';

type Item = NonNullable<MarketDetails['news']>[number] & { listing?: string; name?: string; image?: string };
const STEP = 6;
// The same edge as the server's summary (server/markets/news.mjs): inside it a score is mixed, not a direction.
export const lean = (score: number) => (score > 0.15 ? 'positive' : score < -0.15 ? 'negative' : 'mixed');
const MARK = { positive: ArrowUpRight, mixed: Minus, negative: ArrowDownRight };

const hostOf = (link: string) => {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
/** The publisher's icon only when the link is to its own site; otherwise its initials, to avoid a wrong mark. */
function publisherLogo(item: Item) {
  const host = hostOf(item.link);
  // The publisher's first word of substance: "The" is in a great many addresses.
  const word = (item.publisher ?? '')
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g)
    ?.find(part => !['the', 'der', 'die', 'das', 'les', 'los', 'las'].includes(part));
  return host && word && host.replace(/[^a-z0-9]/g, '').includes(word) ? { type: 'domain' as const, id: host } : null;
}

/** "3 h ago", "2 days ago": how long since, in the interface language. */
function since(at: string) {
  const minutes = Math.round((new Date(at).getTime() - Date.now()) / 60_000);
  const format = new Intl.RelativeTimeFormat(wordsLocale(), { numeric: 'auto', style: 'short' });
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute');
  if (Math.abs(minutes) < 60 * 24) return format.format(Math.round(minutes / 60), 'hour');
  return format.format(Math.round(minutes / (60 * 24)), 'day');
}

function Thumb({ image, onMissing }: { image: string; onMissing: () => void }) {
  const source = useLogoSource(serverUrl(`/api/logo?${new URLSearchParams({ type: 'story', id: image })}`), onMissing);
  // The same box while it is fetched, so the row doesn't move.
  if (!source) return <span className="news-thumb" />;
  return <img className="news-thumb" src={source} alt="" loading="lazy" decoding="async" onError={onMissing} />;
}

export function NewsList({
  items,
  busy,
  onOpen,
}: {
  items: Item[];
  busy?: boolean;
  /** With it, each headline shows its listing, and pressing the listing opens it. */
  onOpen?: (listing: { symbol: string; name: string }) => void;
}) {
  const { t } = useTranslation('markets');
  const [shown, setShown] = useState(STEP);
  const [broken, setBroken] = useState<Set<string>>(new Set());
  return (
    <>
      <ul className="news-list" aria-busy={busy}>
        {items.slice(0, shown).map(item => {
          const tone = typeof item.tone === 'number' ? lean(item.tone) : null;
          const said = tone
            ? t(item.toneBy === 'assistant' ? `news.assistantTone.${tone}` : `news.headlineTone.${tone}`)
            : '';
          const Mark = tone ? MARK[tone] : null;
          return (
            <li key={`${item.listing ?? ''}:${item.link}`}>
              {/* Who published it, by their own mark where the link is to their own site; else their initials. */}
              <span className="news-logo" aria-hidden="true">
                {item.image && !broken.has(item.image) ? (
                  // The story's own picture, through this server; if it can't be had, the publisher's mark stands in.
                  <Thumb image={item.image} onMissing={() => setBroken(now => new Set(now).add(item.image!))} />
                ) : (
                  <Avatar
                    label={item.publisher || hostOf(item.link)}
                    logo={publisherLogo(item)}
                    size={44}
                    letters={2}
                  />
                )}
              </span>
              <div className="news-text">
                <a href={item.link} target="_blank" rel="noopener noreferrer">
                  {item.title}
                </a>
                <small className="muted">
                  {onOpen && item.listing && (
                    <>
                      <button
                        className="news-listing"
                        onClick={() => onOpen({ symbol: item.listing!, name: item.name ?? item.listing! })}
                      >
                        {item.name ?? item.listing}
                      </button>
                      {', '}
                    </>
                  )}
                  {[item.publisher, since(item.at)].filter(Boolean).join(', ')}
                  {item.via && <span className="sr-only">, {t('news.via', { provider: item.via })}</span>}
                </small>
              </div>
              {Mark && (
                <span className={`news-mark ${tone}`} title={said}>
                  <Mark size={15} aria-hidden />
                  <span className="sr-only">{said}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {items.length > shown && (
        <Button variant="ghost" className="news-more" onClick={() => setShown(n => n + STEP)}>
          {t('news.more', { count: Math.min(STEP, items.length - shown) })}
        </Button>
      )}
    </>
  );
}
