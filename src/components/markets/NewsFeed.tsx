// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// News for held and watched listings: kept headlines at once, then a few stale listings are refreshed. Never advice.
import '../../i18n/text/markets';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getNewsFeed, type NewsFeed as Feed } from '../../lib/api';
import { Card } from '../ui/ui';
import { NewsList } from './NewsList';

export function NewsFeed({ onOpen }: { onOpen: (listing: { symbol: string; name: string }) => void }) {
  const { t } = useTranslation('markets');
  const [feed, setFeed] = useState<Feed | null>(null);
  const [reading, setReading] = useState(true);
  useEffect(() => {
    let live = true;
    // What's kept first (no waiting), then the same after a few listings have been read.
    getNewsFeed(false)
      .then(result => live && setFeed(current => current ?? result))
      .catch(() => {});
    getNewsFeed(true)
      .then(result => live && setFeed(result))
      .catch(() => {})
      .finally(() => live && setReading(false));
    return () => {
      live = false;
    };
  }, []);
  // Not known yet whether anything is followed: its place says it is being read, unheard.
  if (!feed && reading) return <span hidden aria-busy="true" />;
  // Nothing followed, or nothing to show once reading is over: the page does without the card.
  if (!feed || !feed.followed || (!feed.items.length && !reading)) return null;
  const leaning = feed.tones.flatMap(tone => (tone.lean === 'mixed' ? [] : [{ ...tone, lean: tone.lean }]));
  return (
    <Card
      title={t('feed.title')}
      subtitle={reading ? t('feed.reading') : t('feed.subtitle', { count: feed.followed })}
      notes={[t('feed.note')]}
    >
      {leaning.length > 0 && (
        <ul className="news-leans" aria-label={t('feed.leans')}>
          {leaning.map(tone => (
            <li key={tone.symbol}>
              <button className={`chip ${tone.lean}`} onClick={() => onOpen(tone)}>
                {t(`feed.lean.${tone.lean}`, { name: tone.name })}
              </button>
            </li>
          ))}
        </ul>
      )}
      <NewsList items={feed.items} busy={reading} onOpen={onOpen} />
      {!feed.items.length && reading && <p className="muted">{t('feed.first')}</p>}
      <p className="form-hint">{t('notAdvice')}</p>
    </Card>
  );
}
