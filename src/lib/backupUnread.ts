// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What a backup holds that this version can't read, said in one sentence: kinds of things, never whose or what's in them.
import type { TFunction } from 'i18next';

import type { BackupUnread } from './api';
import { listText } from './listText';

const KINDS = [
  'facts',
  'alerts',
  'inbox',
  'changes',
  'notifications',
  'rules',
  'watchlist',
  'holdingNotes',
  'drawings',
  'priceLinks',
  'classifications',
  'planning',
  'scenarios',
  'decisions',
  'timelineNotes',
  'monthReviews',
  'plannedTransfers',
  'lifeEvents',
  'targets',
  'strategies',
  'rates',
  'budgets',
  'goals',
  'limits',
  'recurring',
  'reports',
  'snapshots',
  'plan',
  'tax',
  'categories',
  'imports',
  'agreement',
  'assistant',
  'providers',
  'settings',
  'events',
  'preferences',
  'other',
] as const;

/** Null when everything could be read. */
export function unreadText(t: TFunction<'backup'>, unread: BackupUnread[] | undefined) {
  if (!unread?.length) return null;
  const names = unread.map(({ kind, member }) => {
    // A note kept by another version may name a kind this one doesn't know.
    const what = t(`kinds.${KINDS.find(known => known === kind) ?? 'other'}`);
    return member ? t('membersOwn', { what }) : what;
  });
  return t('unread', { kinds: listText(names) });
}
