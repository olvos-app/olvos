// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: catalog of connectors, guided setup, bank sign-in, review, sync and removal.
import '../i18n/text/settings';
import '../i18n/text/sources';

import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  AlertCircle,
  Check,
  Clock3,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  Unplug,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { waitsForRetry } from '../../shared/app/sourcehealth.mjs';
import { appLocale } from '../../shared/core/locale.mjs';
import { useIsMember } from '../app/auth';
import { useChartStyle } from '../app/chartStyles';
import { useData } from '../app/data';
import { usePreferences } from '../app/preferences';
import { useRoute } from '../app/router';
import { useModel } from '../app/useModel';
import { usePhone } from '../app/useWide';
import { AccountDialog } from '../components/accounts/AccountDialog';
import { AccountAvatar, ProviderAvatar } from '../components/identity/Avatar';
import { AddHolding } from '../components/investments/AddHolding';
import { Reconciliation } from '../components/sources/Reconciliation';
import { StatementImport } from '../components/sources/StatementImport';
import { LoadState } from '../components/ui/LoadState';
import { Button } from '../components/ui/primitives/button';
import { SampleRefusal } from '../components/ui/SampleRefusal';
import { TapMenu, TapTrigger } from '../components/ui/TapMenu';
import { Dialog, Segmented } from '../components/ui/ui';
import { accountPage } from '../lib/accountPage';
import { accountValue, institutionOf } from '../lib/model';
import { scrollMotion } from '../lib/motion';
import type { Workspace } from '../types';
import { AddSourceDialog } from './sources/AddSourceDialog';
import { Catalog } from './sources/Catalog';
import { ConfirmDialog } from './sources/ConfirmDialog';
import { RestoredReturn } from './sources/RestoredReturn';
import { ReviewDialog } from './sources/ReviewDialog';
import {
  type Action,
  ago,
  type Archive,
  type Connection,
  intervalLabel,
  type Preview,
  type Provider,
  RUN_ACTIONS,
  sources,
  status,
  until,
} from './sources/shared';
import { ReconnectButton, SourceSettings } from './sources/SourceSettings';
import { SyncOutcome, type SyncResult } from './sources/SyncOutcome';

const KINDS = ['banks', 'investments', 'crypto', 'hand'] as const;
type Kind = (typeof KINDS)[number];

export function Sources() {
  const { t } = useTranslation('sources');
  const { t: ts } = useTranslation('settings');
  const { workspace, setWorkspace, reload } = useData();
  const { detail, format } = usePreferences();
  const model = useModel();
  const phone = usePhone();
  // A pension pot and a file belong to other pages; the sample takes neither, so it says so here instead of leaving.
  const [sampleOnly, setSampleOnly] = useState<'pension' | 'file' | null>(null);
  const member = useIsMember();
  const toPension = () => (workspace?.demo ? setSampleOnly('pension') : navigate('investments', '', { add: 'fund' }));
  const toFile = () => (workspace?.demo ? setSampleOnly('file') : navigate('cash-flow', '', { import: '1' }));
  // Many sources read better as a list: the choice is kept, and a kind can be picked out.
  const [view, setView] = useChartStyle('sources-view', 'cards', ['cards', 'list']);
  const [pickedKind, setKind] = useState<Kind | 'all'>('all');
  const { navigate, params } = useRoute();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [archives, setArchives] = useState<Archive[]>([]);
  const [returnUrl, setReturnUrl] = useState({ current: '', local: '' });
  const [returnCheck, setReturnCheck] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // A failed load shows in the list's place with a retry, never as an empty list.
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // The last "sync all", source by source, until closed; a source synced again from it updates its row.
  const [outcome, setOutcome] = useState<SyncResult[] | null>(null);
  const settle = (id: string, row: Partial<SyncResult>) =>
    setOutcome(
      rows => rows?.map(r => (r.id === id ? { ...r, added: undefined, message: undefined, ...row } : r)) ?? null,
    );
  const [action, setAction] = useState<Action | null>(null);
  const [adding, setAdding] = useState(false);
  const [syncEvery, setSyncEvery] = useState('daily');
  // The importer of the source behind a history archive (its file type, help and options).
  const importerOf = (archiveId: string) => {
    const provider = providers.find(p => p.id === archives.find(a => a.id === archiveId)?.providerId);
    return provider?.importers[0] ? { provider: provider.name, importer: provider.importers[0] } : undefined;
  };

  // Only a source approved at a bank sends anyone back.
  const byBank = connections.some(c => providers.find(p => p.id === c.providerId)?.auth.type === 'redirect');

  async function load() {
    const data = await sources<{
      providers: Provider[];
      connections: Connection[];
      archives: Archive[];
      redirectUrl: string;
      localRedirectUrl: string;
      returnCheck?: boolean;
      syncEvery: string;
    }>('');
    setReturnUrl({ current: data.redirectUrl, local: data.localRedirectUrl });
    setReturnCheck(Boolean(data.returnCheck));
    setSyncEvery(data.syncEvery);
    setProviders(data.providers);
    setConnections(data.connections);
    setArchives(data.archives || []);
    setLoaded(true);
    return data;
  }

  async function sync(connection: Connection) {
    setBusy(connection.id);
    setError('');
    setNotice('');
    try {
      const result = await sources<{
        status: 'synced' | 'review';
        preview?: Preview;
        workspace?: Workspace;
        added?: number;
        warnings?: string[];
      }>('/sync', { connectionId: connection.id });
      settle(connection.id, { status: result.status, added: result.added ?? 0 });
      if (result.status === 'review') {
        setAction({ type: 'review', connection, preview: result.preview! });
      } else {
        setWorkspace(result.workspace!);
        setNotice(
          result.added
            ? t('upToDateNew', { label: connection.label, count: result.added })
            : t('upToDate', { label: connection.label }),
        );
      }
    } catch (e) {
      setError((e as Error).message);
      settle(connection.id, { status: 'error', message: (e as Error).message });
    } finally {
      setBusy('');
      void load().catch(() => {});
    }
  }

  async function syncAll() {
    setBusy('all');
    setError('');
    setNotice('');
    try {
      const { results } = await sources<{ results: SyncResult[] }>('/sync-all', {});
      const fileOnly = new Set(connections.filter(c => c.fileOnly).map(c => c.id));
      setOutcome(results.filter(r => !fileOnly.has(r.id)));
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
      void load().catch(() => {});
    }
  }

  // Returning from a bank sign-in: #/sources?connected=<id> or ?error=…
  useEffect(() => {
    load()
      .then(data => {
        // The address only says that it failed, never why: its words could be anyone's, so the connection's own are shown.
        if (params.error) {
          const failed = data.connections.find(c => c.id === params.connection);
          setError(failed?.lastError ?? t('signInFailed'));
        }
        const returned = params.connected && data.connections.find(c => c.id === params.connected);
        if (returned) {
          setNotice(t('approved'));
          void sync(returned);
        }
        // The phone app returns without the bank's answer in its address (that went to the browser): the connection's
        // state says how it went.
        const back = params.returned && data.connections.find(c => c.id === params.returned);
        if (back && ['configured', 'ready'].includes(back.status)) {
          setNotice(t('approved'));
          void sync(back);
        } else if (back) {
          setError(t('notApproved', { label: back.label }));
        }
        if (params.connected || params.error || params.returned) {
          navigate('sources', '', {}, { replace: true });
        }
      })
      .catch(() => setLoadError(t('loadFailed')));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const retryLoad = () => {
    setLoadError('');
    load().catch(() => setLoadError(t('loadFailed')));
  };
  // The list that couldn't be read without a connection is read again when the connection is back.
  useEffect(() => {
    if (!loadError) return;
    window.addEventListener('online', retryLoad);
    return () => window.removeEventListener('online', retryLoad);
  }, [loadError]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!workspace) return null;

  // Statement-only sources never sync, so Sync all and the schedule only matter when another source exists.
  const syncable = connections.some(c => !c.fileOnly);
  const sampleSources = workspace.demo ? workspace.accounts.filter(a => a.source?.providerId === 'demo') : [];
  const accountsFor = (c: Connection) => workspace.accounts.filter(a => a.source?.connectionId === c.id);
  // History kept from removed sources (bank accounts' internal value records don't count).
  const linkedArchives = new Set(
    connections.flatMap(c => [
      c.archiveId,
      ...Object.values((c as Connection & { archiveIds?: Record<string, string> }).archiveIds || {}),
    ]),
  );
  // A source's total in the reporting currency, debts subtracted; unknown when any account lacks a rate, so a part is
  // never shown as the whole.
  const worth = (linked: Workspace['accounts']) =>
    linked.reduce<number | null>((sum, a) => {
      const value = accountValue(a, model.value);
      return sum === null || value === null ? null : sum + (a.kind === 'Debt' ? -1 : 1) * value;
    }, 0);
  // The kind of place a source is, for picking some out: from what its accounts are, else from its provider.
  const kindOf = (c: Connection): Kind => {
    const linked = accountsFor(c);
    if (c.providerId === 'manual') return 'hand';
    if (linked.some(a => a.kind === 'Crypto')) return 'crypto';
    if (linked.some(a => a.kind === 'Investments')) return 'investments';
    const category = providers.find(p => p.id === c.providerId)?.category;
    return category === 'crypto' ? 'crypto' : category === 'broker' ? 'investments' : 'banks';
  };
  const kinds = KINDS.filter(value => connections.some(c => kindOf(c) === value));
  // A picked kind with no sources left, or no picker, falls back to everything.
  const kind = pickedKind !== 'all' && kinds.length > 1 && kinds.includes(pickedKind) ? pickedKind : 'all';
  const orphanArchives = archives.filter(
    a => !linkedArchives.has(a.id) && (a.counts.trade || 0) + (a.counts.activity || 0) > 0,
  );

  const importing = action?.type === 'statement' ? importerOf(action.archiveId) : undefined;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title-line">
            <h1>{t('title')}</h1>
            {/* On a phone the actions sit on the title's line, whole: nothing to scroll sideways for. */}
            {phone && connections.length > 0 && (
              <div className="page-title-actions">
                {syncable && (
                  <button
                    className="icon-btn"
                    disabled={!!busy}
                    aria-label={busy === 'all' ? t('syncingAll') : t('syncAll')}
                    onClick={() => void syncAll()}
                  >
                    <RefreshCw size={17} className={busy === 'all' ? 'spin' : ''} />
                  </button>
                )}
                <Button
                  variant="primary"
                  className="page-main"
                  aria-label={t('add')}
                  onClick={() => setAction({ type: 'add' })}
                >
                  <Plus size={15} />
                  <span aria-hidden="true">{t('addShort')}</span>
                </Button>
                <Reconciliation inMenu />
              </div>
            )}
          </div>
          <p>{t('intro')}</p>
        </div>
        {(!phone || !connections.length) && (
          <div className="page-actions">
            <Reconciliation />
            {connections.length > 0 && (
              <>
                {syncable && (
                  <Button disabled={!!busy} onClick={() => void syncAll()} title={t('syncAllTitle')}>
                    <RefreshCw size={15} className={busy === 'all' ? 'spin' : ''} />
                    {busy === 'all' ? t('syncingAll') : t('syncAll')}
                  </Button>
                )}
                <Button variant="primary" className="page-add" onClick={() => setAction({ type: 'add' })}>
                  <Plus size={15} />
                  <span>{t('add')}</span>
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {syncable && (
        <p className="sync-summary">
          <Clock3 size={14} /> {t('schedule', { interval: intervalLabel(ts, syncEvery) })}{' '}
          <button className="text-button" onClick={() => navigate('settings', 'data')}>
            {t('changeDefault')}
          </button>{' '}
          {/* On a phone the schedule keeps to one line; each source's own menu holds its setting. */}
          {!phone && t('perSource')}
        </p>
      )}
      {error && (
        <div className="alert error" role="alert">
          <AlertCircle size={16} />
          {error}
        </div>
      )}
      {returnCheck && !member && byBank && (
        <RestoredReturn
          current={returnUrl.current}
          onDone={current => {
            setReturnUrl({ ...returnUrl, current: current || returnUrl.local });
            setReturnCheck(false);
          }}
          onError={setError}
        />
      )}
      {notice && (
        <div className="alert success" role="status">
          <Check size={16} />
          <span>{notice}</span>
        </div>
      )}
      {outcome && (
        <SyncOutcome
          results={outcome}
          busy={busy}
          onSync={id => {
            const connection = connections.find(c => c.id === id);
            if (connection) void sync(connection);
          }}
          onShow={id => {
            // A filter may hide its card: show every kind first, then go to it once drawn.
            setKind('all');
            requestAnimationFrame(() => {
              const card = document.getElementById(`source-${id}`);
              card?.scrollIntoView({
                block: 'center',
                behavior: scrollMotion(),
              });
              card?.focus({ preventScroll: true });
            });
          }}
          onClose={() => setOutcome(null)}
        />
      )}
      {!loaded && <LoadState label={t('title')} error={loadError} retry={retryLoad} />}

      {/* The sample's synced sources have no connection of their own: listed here so each source's page is a tap away. */}
      {loaded && !connections.length && sampleSources.length > 0 && (
        <section className="card" aria-labelledby="sample-sources">
          <div className="card-head">
            <div>
              <h2 id="sample-sources">{t('sampleSources')}</h2>
              <p>{t('sampleSourcesHint')}</p>
            </div>
          </div>
          <div className="card-body list">
            {sampleSources.map(a => (
              <button key={a.id} className="list-row" onClick={() => navigate('investments', a.id)}>
                <AccountAvatar account={a} size={36} />
                <span className="grow">
                  <strong>{a.institution}</strong>
                  <small className="muted">{a.name}</small>
                </span>
                <span className="end num">{(v => (v === null ? '—' : format(v)))(accountValue(a, model.value))}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {loaded && !connections.length && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>{t('together')}</h2>
              <p>{t('togetherHint')}</p>
            </div>
          </div>
          <div className="card-body">
            <Catalog
              providers={providers}
              initialTab={params.tab}
              onPick={provider => setAction({ type: 'add', provider })}
              onManual={() => setAction({ type: 'manual' })}
              onPension={toPension}
              onCsv={toFile}
            />
          </div>
        </section>
      )}

      {connections.length > 1 && (
        <div className="source-tools">
          {kinds.length > 1 && (
            <Segmented<Kind | 'all'>
              label={t('kinds.label')}
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: t('kinds.all'), count: connections.length },
                ...kinds.map(value => ({
                  value,
                  label: t(`kinds.${value}`),
                  count: connections.filter(c => kindOf(c) === value).length,
                })),
              ]}
            />
          )}
          <span className="grow" />
          <Segmented
            label={t('view.label')}
            value={view}
            onChange={setView}
            options={[
              { value: 'cards', label: t('view.cards') },
              { value: 'list', label: t('view.list') },
            ]}
          />
        </div>
      )}
      <div className={`source-cards${view === 'list' ? ' as-list' : ''}`}>
        {connections
          .filter(connection => kind === 'all' || kindOf(connection) === kind)
          .map(connection => {
            const provider = providers.find(p => p.id === connection.providerId);
            const linked = accountsFor(connection);
            const institution = institutionOf(linked);
            const archive = archives.find(a => a.id === connection.archiveId);
            const needsReconnect = ['expired', 'disconnected', 'authorizing'].includes(connection.status);
            // Connected but no account brought in yet (the review was closed or refused): the card shows the step left.
            const waiting =
              !connection.fileOnly && !needsReconnect && connection.status !== 'error' && linked.length === 0;
            const s = waiting ? { tone: 'configured', text: t('status.notImported') } : status(t, connection);
            const investments = linked.some(a => a.kind === 'Investments' || a.kind === 'Crypto');
            // Holdings typed in: no sync or statement, so the card offers adding a holding and says when it changed.
            const handKept = connection.providerId === 'manual';
            return (
              <section className="card source-card" key={connection.id} id={`source-${connection.id}`} tabIndex={-1}>
                <header>
                  {institution || (handKept && linked[0]) ? (
                    // The institution behind an aggregator; for holdings typed in, the account's own picture.
                    <AccountAvatar account={(institution ?? linked[0])!} size={40} />
                  ) : (
                    <ProviderAvatar
                      name={provider?.name || connection.label}
                      website={provider?.website ?? null}
                      size={40}
                    />
                  )}
                  <div>
                    <h3>{connection.label}</h3>
                    <p>
                      {handKept
                        ? t('handKeptAbout')
                        : linked.length > 0
                          ? [
                              t('accountsCount', { count: linked.length }),
                              ...(worth(linked) === null ? [] : [format(worth(linked)!)]),
                            ].join(', ')
                          : (provider?.name ?? connection.providerId)}
                    </p>
                  </div>
                  <span className={`status ${s.tone}`}>
                    <i />
                    {s.text}
                  </span>
                  <TapMenu>
                    <TapTrigger className="icon-btn" aria-label={t('moreActions', { label: connection.label })}>
                      <MoreHorizontal size={18} />
                    </TapTrigger>
                    <Menu.Portal>
                      <Menu.Content className="menu" align="end" sideOffset={6}>
                        <Menu.Item className="menu-item" onSelect={() => setAction({ type: 'settings', connection })}>
                          <Settings2 size={15} />
                          {t('settings')}
                        </Menu.Item>
                        {connection.archiveId && provider?.importers.length && (!connection.fileOnly || handKept) ? (
                          <Menu.Item
                            className="menu-item"
                            onSelect={() =>
                              setAction({
                                type: 'statement',
                                archiveId: connection.archiveId!,
                                label: connection.label,
                              })
                            }
                          >
                            <Upload size={15} />
                            {handKept ? t('importList') : t('importStatement')}
                          </Menu.Item>
                        ) : null}
                        {connection.status !== 'disconnected' && !connection.fileOnly && (
                          <Menu.Item
                            className="menu-item"
                            onSelect={() => setAction({ type: 'disconnect', connection })}
                          >
                            <Unplug size={15} />
                            {t('disconnect')}
                          </Menu.Item>
                        )}
                        <Menu.Separator className="menu-sep" />
                        <Menu.Item
                          className="menu-item danger-item"
                          onSelect={() => setAction({ type: 'remove', connection })}
                        >
                          <Trash2 size={15} />
                          {t('remove')}
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Portal>
                  </TapMenu>
                </header>
                {handKept ? (
                  <div className="source-facts">
                    <div>
                      {t('lastChange')}
                      <strong>{ago(t, connection.lastAppliedAt)}</strong>
                    </div>
                    <div>
                      {t('history')}
                      <strong>{t('entries', { count: archive?.counts.activity || 0 })}</strong>
                    </div>
                  </div>
                ) : (
                  <div className="source-facts">
                    <div>
                      {connection.fileOnly ? t('lastImport') : waiting ? t('lastChecked') : t('lastSynced')}
                      <strong>
                        {ago(
                          t,
                          waiting ? (connection.lastFetchedAt ?? connection.lastAppliedAt) : connection.lastAppliedAt,
                        )}
                      </strong>
                    </div>
                    <div>
                      {t(waitsForRetry(connection) ? 'nextTry' : 'nextSync')}
                      <strong>
                        {connection.fileOnly
                          ? t('manual')
                          : connection.nextSyncAt
                            ? until(t, connection.nextSyncAt)
                            : connection.status === 'ready' && !connection.needsReview
                              ? t('off')
                              : '—'}
                      </strong>
                    </div>
                    <div>
                      {archive ? t('history') : t('accessUntil')}
                      <strong>
                        {archive
                          ? connection.fileOnly
                            ? t('rows', { count: archive.counts.activity || 0 })
                            : t('trades', { count: archive.counts.trade || 0 })
                          : connection.consentExpiresAt
                            ? new Date(connection.consentExpiresAt).toLocaleDateString(appLocale(), {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })
                            : '—'}
                      </strong>
                    </div>
                  </div>
                )}
                {connection.lastError && (
                  <p className="source-error">
                    <AlertCircle size={15} />
                    {connection.lastError}
                  </p>
                )}
                <div className="source-card-actions">
                  {handKept ? (
                    <Button onClick={() => setAdding(true)}>
                      <Plus size={15} />
                      {t('addHolding')}
                    </Button>
                  ) : connection.fileOnly && connection.archiveId ? (
                    <Button
                      onClick={() =>
                        setAction({ type: 'statement', archiveId: connection.archiveId!, label: connection.label })
                      }
                    >
                      <Upload size={15} />
                      {t('importStatement')}
                    </Button>
                  ) : needsReconnect && provider ? (
                    <ReconnectButton provider={provider} connection={connection} onError={setError} />
                  ) : (
                    <Button disabled={!!busy} onClick={() => sync(connection)}>
                      <RefreshCw size={15} className={busy === connection.id ? 'spin' : ''} />
                      {busy === connection.id ? t('syncing') : waiting ? t('reviewImport') : t('syncNow')}
                    </Button>
                  )}
                  {linked.length > 0 && (
                    <Button
                      variant="secondary"

                      onClick={() =>
                        linked.length === 1
                          ? navigate(...accountPage(linked[0]!))
                          : navigate(investments ? 'investments' : 'cash-flow')
                      }
                    >
                      {investments ? t('viewInvestments') : t('viewTransactions')}
                    </Button>
                  )}
                </div>
                {connection.runs.length > 0 && detail === 'advanced' && (
                  <details className="source-history">
                    <summary>
                      <Clock3 size={13} />
                      {t('recent')}
                    </summary>
                    {/* One line per sync: what it changed, or what failed. */}
                    <ul>
                      {connection.runs
                        // A sync reads, then saves: the save line says what changed, so the read gets no line.
                        .filter(
                          run => run.status !== 'success' || !['preview', 'authorize', 'details'].includes(run.action),
                        )
                        .slice(0, 6)
                        .map(run => (
                          <li key={run.id} className={run.status === 'error' ? 'failed' : ''}>
                            {run.status === 'error' ? (
                              <X size={13} aria-label={t('failed')} />
                            ) : (
                              <Check size={13} aria-label={t('done')} />
                            )}
                            <span>
                              {run.message ||
                                (RUN_ACTIONS.includes(run.action as (typeof RUN_ACTIONS)[number])
                                  ? t(`runs.${run.action as (typeof RUN_ACTIONS)[number]}`)
                                  : run.action)}
                            </span>
                            <time>{ago(t, run.finishedAt)}</time>
                          </li>
                        ))}
                    </ul>
                  </details>
                )}
              </section>
            );
          })}
      </div>

      {orphanArchives.length > 0 && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="card-head">
            <div>
              <h2>{t('saved')}</h2>
              <p>{t('savedHint')}</p>
            </div>
          </div>
          <div className="list" style={{ paddingTop: 8 }}>
            {orphanArchives.map(a => (
              <div className="list-row" key={a.id}>
                <span className="grow">
                  <strong>{a.label}</strong>
                  <small>{t('savedCounts', { trades: a.counts.trade || 0, movements: a.counts.activity || 0 })}</small>
                </span>
                {providers.find(p => p.id === a.providerId)?.importers.length ? (
                  <Button
                    variant="secondary"
                    onClick={() => setAction({ type: 'statement', archiveId: a.id, label: a.label })}
                  >
                    {t('importStatement')}
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      )}

      {action?.type === 'add' && (
        <AddSourceDialog
          providers={providers}
          initial={action.provider}
          returnUrl={returnUrl}
          onReturnUrl={setReturnUrl}
          onClose={() => setAction(null)}
          onManual={() => setAction({ type: 'manual' })}
          onPension={() => {
            setAction(null);
            toPension();
          }}
          onCsv={() => {
            setAction(null);
            toFile();
          }}
          onConnected={async (connection, next) => {
            await load();
            if (next === 'import' && connection.archiveId) {
              await reload();
              setAction({ type: 'statement', archiveId: connection.archiveId, label: connection.label });
            } else if (next === 'preview') {
              setAction(null);
              await sync(connection);
            }
          }}
        />
      )}
      {action?.type === 'manual' && <AccountDialog account={null} onClose={() => setAction(null)} />}
      {sampleOnly && (
        <Dialog
          title={t(sampleOnly === 'pension' ? 'catalog.pension' : 'catalog.file')}
          onClose={() => setSampleOnly(null)}
        >
          <SampleRefusal
            text={t(member ? 'catalog.sampleMember' : 'catalog.sample')}
            member={member}
            onClose={() => setSampleOnly(null)}
          />
        </Dialog>
      )}
      {adding && (
        <AddHolding
          onClose={() => setAdding(false)}
          onSaved={() => {
            void load();
          }}
        />
      )}
      {action?.type === 'settings' && (
        <SourceSettings
          connection={action.connection}
          provider={providers.find(p => p.id === action.connection.providerId)}
          syncEvery={syncEvery}
          onClose={() => setAction(null)}
          onKeys={provider => setAction({ type: 'keys', connection: action.connection, provider })}
          onSaved={async () => {
            setAction(null);
            await load();
            await reload();
          }}
        />
      )}
      {action?.type === 'keys' && (
        <AddSourceDialog
          providers={providers}
          initial={action.provider}
          existing={action.connection}
          returnUrl={returnUrl}
          onReturnUrl={setReturnUrl}
          onClose={() => setAction(null)}
          onManual={() => setAction(null)}
          onPension={() => setAction(null)}
          onCsv={() => setAction(null)}
          onConnected={async connection => {
            await load();
            setAction(null);
            await sync(connection);
          }}
        />
      )}
      {action?.type === 'review' && (
        <ReviewDialog
          workspace={workspace}
          connection={action.connection}
          preview={action.preview}
          onClose={() => setAction(null)}
          onSaved={(next, added) => {
            settle(action.connection.id, { status: 'synced', added });
            const label = action.connection.label;
            const message = added ? t('reviewSavedNew', { label, count: added }) : t('reviewSaved', { label });
            const first = !workspace.accounts.length;
            setWorkspace(next);
            setAction(null);
            void load();
            // The first accounts go straight to the overview; the confirmation follows.
            if (first) {
              navigate('overview');
              window.dispatchEvent(new CustomEvent('olvos:notice', { detail: message }));
            } else {
              setNotice(message);
            }
          }}
        />
      )}
      {action?.type === 'statement' && importing && (
        <Dialog title={t('importTitle')} wide onClose={() => setAction(null)}>
          <StatementImport
            archiveId={action.archiveId}
            label={action.label}
            provider={importing.provider}
            importer={importing.importer}
            onDone={result => {
              setAction(null);
              setNotice(
                t('importResult', { added: result.added, duplicates: result.duplicates, skipped: result.skipped }),
              );
              void load();
              void reload();
            }}
          />
        </Dialog>
      )}
      {(action?.type === 'remove' || action?.type === 'disconnect') && (
        <ConfirmDialog
          action={action.type}
          connection={action.connection}
          linkedAccounts={accountsFor(action.connection).map(a => a.id)}
          onClose={() => setAction(null)}
          onDone={async (message, next) => {
            if (next) setWorkspace(next);
            setAction(null);
            setNotice(message);
            await load();
          }}
        />
      )}
    </>
  );
}
