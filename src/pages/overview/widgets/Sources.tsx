// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The connected sources and whether each is up to date.
import '../../../i18n/text/overview';

import { AlertCircle, CircleCheck, PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { waitsForRetry } from '../../../../shared/app/sourcehealth.mjs';
import { useData } from '../../../app/data';
import { useRoute } from '../../../app/router';
import { useRead } from '../../../app/useRead';
import { AccountAvatar, ProviderAvatar } from '../../../components/identity/Avatar';
import { api } from '../../../lib/api';
import { daysUntil } from '../../../lib/dates';
import { institutionOf } from '../../../lib/model';
import { ENDING_SOON } from '../../sources/shared';
import { type WidgetDefinition } from './index';
import { agoShort, Head, ROWS, rowsOption, type WidgetProps } from './shared';

type SourceStatus = {
  id: string;
  providerId: string;
  label: string;
  status: string;
  lastAppliedAt?: string;
  nextSyncAt?: string | null;
  consentExpiresAt?: string | null;
  accountMappings?: Record<string, string>;
  fileOnly?: boolean;
};
type ProviderInfo = { id: string; name: string; website: string | null };

type SourcesAnswer = { connections: SourceStatus[]; providers: ProviderInfo[] };
/**
 * The last sync status read in this session: live status bypasses the read cache, so a revisit shows this until the
 * fresh answer arrives.
 */
let lastSources: SourcesAnswer | null = null;

function SourcesWidget({ options }: WidgetProps) {
  const { t } = useTranslation('overview');
  const { revision, workspace } = useData();
  const { navigate } = useRoute();
  const read = useRead(
    () => api<SourcesAnswer>('sources').then(result => (lastSources = result)),
    [],
    () => lastSources,
    [revision],
  );
  const data = read.data;
  const rows = (data?.connections ?? []).map(c => {
    const left = daysUntil(c.consentExpiresAt);
    const retrying = waitsForRetry(c);
    const problem =
      c.status === 'error' && !retrying
        ? t('sources.attention')
        : c.status === 'expired'
          ? t('sources.expired')
          : c.status === 'authorizing'
            ? t('sources.waiting')
            : left !== null && left <= ENDING_SOON
              ? t('sources.ends', { count: left })
              : // Connected, but none of its accounts was brought in: not up to date, there is a step left.
                !c.fileOnly && !Object.values(c.accountMappings ?? {}).some(id => id !== 'skip')
                ? t('sources.notImported')
                : null;
    return {
      c,
      problem,
      retrying,
      provider: data?.providers.find(p => p.id === c.providerId),
      institution: institutionOf((workspace?.accounts ?? []).filter(a => a.source?.connectionId === c.id)),
      // Holdings typed in: the account's own picture.
      handKept:
        c.providerId === 'manual' ? (workspace?.accounts ?? []).find(a => a.source?.connectionId === c.id) : undefined,
    };
  });
  // The sample's synced accounts have no connection of their own.
  const samples =
    data && !rows.length && workspace?.demo ? workspace.accounts.filter(a => a.source?.providerId === 'demo') : [];
  rows.sort((a, b) => Number(!a.problem) - Number(!b.problem));
  const issues = rows.filter(r => r.problem).length;
  return (
    <>
      <Head
        title={t('sources.title')}
        loading={!data && !read.failed}
        failed={read.failed && !data ? { what: t('sources.readWhat'), retry: read.retry } : undefined}
        subtitle={
          !data
            ? undefined
            : !rows.length && !samples.length
              ? t('sources.none')
              : issues
                ? t('sources.issues', { count: issues })
                : rows.some(r => r.retrying)
                  ? undefined
                  : t('sources.allGood')
        }
        to="sources"
        // With nothing connected the card is its heading and the one thing to do.
        label={data && !rows.length && !samples.length ? t('sources.connect') : t('sources.manage')}
      />
      <div className="list" style={rows.length || samples.length ? { paddingTop: 8 } : undefined}>
        {samples.slice(0, rowsOption(options)).map(account => (
          <button className="list-row" key={account.id} onClick={() => navigate('sources')}>
            <AccountAvatar account={account} />
            <span className="grow">
              <strong>{account.institution}</strong>
              <small>{account.name}</small>
            </span>
            <span className="source-state ok">
              <CircleCheck size={14} />
              {t('sources.synced', { when: agoShort(t, account.source!.asOf) })}
            </span>
          </button>
        ))}
        {rows.slice(0, rowsOption(options)).map(({ c, problem, retrying, provider, institution, handKept }) => (
          <button className="list-row" key={c.id} onClick={() => navigate('sources')}>
            {institution || handKept ? (
              <AccountAvatar account={(institution ?? handKept)!} />
            ) : (
              <ProviderAvatar name={provider?.name || c.label} website={provider?.website ?? null} />
            )}
            <span className="grow">
              <strong>{c.label}</strong>
              {/* A bank reached through an open-banking provider shows its own name, not the provider's. */}
              {!institution && (provider?.name || c.providerId) !== c.label && (
                <small>{provider?.name || c.providerId}</small>
              )}
            </span>
            <span className={`source-state ${problem || retrying ? 'warn' : 'ok'}`}>
              {problem || retrying ? <AlertCircle size={14} /> : <CircleCheck size={14} />}
              {problem ||
                (retrying && t('sources.retrying')) ||
                (c.lastAppliedAt
                  ? t(c.fileOnly ? 'sources.updated' : 'sources.synced', { when: agoShort(t, c.lastAppliedAt) })
                  : t('sources.connected'))}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

export const definition: WidgetDefinition = {
  id: 'sources',
  icon: PlugZap,
  component: SourcesWidget,
  w: 6,
  h: 10,
  options: [ROWS],
};
