// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: the shapes the server sends, the one way to call it, and the small labels every part shares.
import type { TFunction } from 'i18next';

import { SYNC_INTERVALS, waitsForRetry } from '../../../shared/app/sourcehealth.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { type Importer } from '../../components/sources/StatementImport';
import { api } from '../../lib/api';
import { daysUntil } from '../../lib/dates';
import { APP } from '../../lib/server';

// Types mirroring server/connectors/sdk.mjs manifests.
export type Field = {
  name: string;
  label: string;
  type: 'text' | 'secret' | 'textarea';
  help?: string;
  placeholder?: string;
  optional?: boolean;
};

export type Provider = {
  id: string;
  name: string;
  category: string;
  description: string;
  regions: string[];
  website: string | null;
  docs: string | null;
  provides: string[];
  /** How far back it reads and how often it can (server/connectors/sdk.mjs); null when its code doesn't say. */
  reach?: {
    days?: number;
    all?: boolean;
    perSync?: number;
    max?: number;
    perDay?: number;
    daily?: boolean;
  } | null;
  status: 'stable' | 'beta';
  auth: {
    type: 'api-keys' | 'redirect' | 'public' | 'none';
    fields: Field[];
    steps: string[];
    consentDays: number | null;
  };
  importers: Importer[];
};

export type Run = { id: string; action: string; status: string; finishedAt: string; message?: string };

export type Archive = { id: string; providerId: string; label: string; counts: Record<string, number> };

export type Connection = {
  id: string;
  archiveId?: string;
  providerId: string;
  label: string;
  status: string;
  lastFetchedAt?: string;
  lastAppliedAt?: string;
  lastError?: string;
  consentExpiresAt?: string | null;
  accountMappings?: Record<string, string>;
  syncEvery?: string;
  nextSyncAt?: string | null;
  /** It lists an account nobody has answered for yet, so it waits instead of syncing. */
  needsReview?: boolean;
  /** Filled by importing statements (no API): no sync, no keys. */
  fileOnly?: boolean;
  runs: Run[];
};

export type SourceAccount = {
  externalId: string;
  name: string;
  institution: string;
  kind: string;
  currency: string;
  amount: string;
  /** What a cash account below zero owes; its amount is then zero. */
  overdraft?: string;
  asOf: string;
};

export type Preview = {
  id: string;
  connectionId: string;
  snapshot: { accounts: SourceAccount[]; transactions?: { accountExternalId: string }[]; warnings: string[] };
};

export type Action =
  | { type: 'add'; provider?: Provider }
  | { type: 'manual' }
  | { type: 'review'; connection: Connection; preview: Preview }
  | { type: 'statement'; archiveId: string; label: string }
  | { type: 'remove' | 'disconnect'; connection: Connection }
  | { type: 'settings'; connection: Connection }
  | { type: 'keys'; connection: Connection; provider: Provider };

export const sources = <R>(path: string, body?: unknown) => api<R>(`sources${path}`, body);

/**
 * Off to the bank's page to approve access. The browser comes back here with the answer; the phone app opens the
 * phone's browser, so on return it reopens Sources and reads the connection's state.
 */
export function leaveToAuthorize(url: string, connectionId: string) {
  if (APP) {
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', back);
      window.location.hash = `#/sources?returned=${encodeURIComponent(connectionId)}`;
      window.location.reload();
    };
    document.addEventListener('visibilitychange', back);
  }
  window.location.assign(url);
}

export const RUN_ACTIONS = ['import', 'details', 'prices', 'preview', 'authorize'] as const;

/** A sync interval's name, from Settings' own wording. */
export const intervalLabel = (ts: TFunction<'settings'>, value: string) =>
  (SYNC_INTERVALS as readonly string[]).includes(value)
    ? ts(`sync.choices.${value as (typeof SYNC_INTERVALS)[number]}`)
    : value;

export type T = TFunction<'sources'>;

export const AUTH_TYPES = ['api-keys', 'redirect', 'public', 'none'] as const;

export const authLabel = (t: T, type: string) =>
  t(`auth.${(AUTH_TYPES as readonly string[]).includes(type) ? (type as (typeof AUTH_TYPES)[number]) : 'api-keys'}`);

export function ago(t: T, iso?: string) {
  if (!iso) return t('never');
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return t('justNow');
  if (minutes < 60) return t('minutesAgo', { count: minutes });
  if (minutes < 60 * 24) return t('hoursAgo', { count: Math.round(minutes / 60) });
  return new Date(iso).toLocaleDateString(appLocale(), { day: 'numeric', month: 'short' });
}

/** How many days before a permission ends it starts being said. */
export const ENDING_SOON = 14;

export function status(t: T, c: Connection) {
  const days = daysUntil(c.consentExpiresAt);
  if (c.status === 'expired') return { tone: 'error', text: t('status.expired') };
  if (c.status === 'authorizing') return { tone: 'configured', text: t('status.authorizing') };
  if (c.status === 'error' && !waitsForRetry(c)) return { tone: 'error', text: t('status.error') };
  if (c.status === 'disconnected') return { tone: '', text: t('status.disconnected') };
  if (days !== null && days <= ENDING_SOON) return { tone: 'configured', text: t('status.expires', { count: days }) };
  if (waitsForRetry(c)) return { tone: 'configured', text: t('status.retrying') };
  if (c.fileOnly) {
    return c.lastAppliedAt
      ? { tone: 'ready', text: t('status.imported') }
      : { tone: 'configured', text: t('status.importStatement') };
  }
  // Synced before, as on the server a backup came from: nothing syncs by itself until a person does it once.
  if (c.status === 'configured') {
    return { tone: 'configured', text: t(c.lastAppliedAt ? 'status.resume' : 'status.configured') };
  }
  return { tone: 'ready', text: t('status.connected') };
}

/** "in 5 h", "in 2 days", "soon". */
export function until(t: T, iso: string) {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (minutes < 5) return t('soon');
  if (minutes < 60) return t('inMinutes', { count: minutes });
  if (minutes < 60 * 36) return t('inHours', { count: Math.round(minutes / 60) });
  return t('inDays', { count: Math.round(minutes / 1440) });
}
