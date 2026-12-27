// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Market data: price providers in order, with switches and own keys. Keys are write-only once saved.
import '../../i18n/text/settings';

import { ArrowDown, ArrowUp, ExternalLink, KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  configureMarketProviders,
  getMarketProviders,
  type MarketProvider,
  readFailure,
  setMarketProviderKey,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { ConfirmStep } from '../ui/ConfirmStep';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SectionHeading } from '../ui/SectionHeading';
import { InfoTip, Switch } from '../ui/ui';

export function MarketData({ forcedOff }: { forcedOff: boolean }) {
  const { t } = useTranslation('settings');
  const [list, setList] = useState<MarketProvider[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    getMarketProviders()
      .then(value => live && setList(value))
      .catch(e => live && setError(readFailure(e, t('marketData.loadFailed'))));
    return () => {
      live = false;
    };
  }, [t, attempt]);

  const run = async (change: () => Promise<MarketProvider[]>) => {
    setBusy(true);
    setError('');
    try {
      setList(await change());
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : t('marketData.failed'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const order = list?.map(p => p.id) ?? [];
  const off = list?.filter(p => p.switchedOff && !p.optIn).map(p => p.id) ?? [];
  // Opt-in providers are switched by name, never by being left out of the off-list.
  const optedIn = list?.filter(p => p.optIn && p.on).map(p => p.id) ?? [];
  const move = (index: number, by: -1 | 1) => {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    void run(() => configureMarketProviders({ order: next }));
  };
  const toggle = (id: string, on: boolean) =>
    void run(() =>
      configureMarketProviders(
        list?.find(p => p.id === id)?.optIn
          ? { on: on ? [...optedIn, id] : optedIn.filter(x => x !== id) }
          : { off: on ? off.filter(x => x !== id) : [...off, id] },
      ),
    );
  const saveKey = async (id: string, value: string | null) => {
    if (await run(() => setMarketProviderKey({ id, key: value }))) {
      setEditing(null);
      setKey('');
    }
  };

  return (
    <section className="card settings-card">
      <SectionHeading>{t('marketData.title')}</SectionHeading>
      <p className="muted">{forcedOff ? t('marketData.forcedOff') : t('marketData.intro')}</p>
      {!list && (
        <LoadState
          label={t('marketData.title')}
          error={error}
          retry={() => {
            setError('');
            setAttempt(n => n + 1);
          }}
        />
      )}
      {list && (
        <ol className="provider-list">
          {list.map((p, i) => (
            <li key={p.id} className="provider-row">
              <span className="provider-rank" aria-hidden>
                {i + 1}
              </span>
              <div className="provider-text">
                <strong>
                  {p.name} <InfoTip label={p.name}>{p.note}</InfoTip> <span className="chip">{p.region}</span>
                  {p.needsKey && !p.hasKey && <span className="chip">{t('marketData.needsKey')}</span>}
                </strong>
                <small>{p.covers.join(', ')}</small>
                {/* A key saved and not yet used is only a key: whether it works is said once it has been asked. */}
                {p.needsKey && p.hasKey && !p.status && <small className="muted">{t('marketData.notChecked')}</small>}
                {p.status && (
                  <small className={p.status.ok ? 'muted' : 'negative'}>
                    {p.status.ok
                      ? t('marketData.answered', { date: shortDate(p.status.at.slice(0, 10)) })
                      : t('marketData.lastFailed', { error: p.status.error })}
                  </small>
                )}
                {editing === p.id && (
                  <form
                    className="provider-key"
                    onSubmit={e => {
                      e.preventDefault();
                      void saveKey(p.id, key);
                    }}
                  >
                    <label>
                      <span>{t('marketData.keyLabel', { name: p.name })}</span>
                      <input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={key}
                        onChange={e => setKey(e.target.value)}
                      />
                    </label>
                    <a href={p.url} target="_blank" rel="noreferrer noopener">
                      {t('marketData.getKey')} <ExternalLink size={12} aria-hidden />
                    </a>
                    <div className="provider-key-actions">
                      {p.hasKey && (
                        <ConfirmStep
                          note={t('marketData.removeKeyNote')}
                          action={t('marketData.removeKey')}
                          busy={busy}
                          onConfirm={() => saveKey(p.id, null)}
                          trigger={ask => (
                            <Button variant="ghost" type="button" disabled={busy} onClick={ask}>
                              {t('marketData.removeKey')}
                            </Button>
                          )}
                        />
                      )}
                      <Button variant="secondary" type="button" onClick={() => setEditing(null)}>
                        {t('marketData.cancel')}
                      </Button>
                      <Button variant="primary" type="submit" disabled={busy || !key.trim()}>
                        {t('marketData.saveKey')}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
              <div className="provider-actions">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('marketData.moveUp', { name: p.name })}
                  disabled={busy || i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('marketData.moveDown', { name: p.name })}
                  disabled={busy || i === list.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={15} />
                </Button>
                {p.needsKey && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={
                      p.hasKey ? t('marketData.changeKey', { name: p.name }) : t('marketData.addKey', { name: p.name })
                    }
                    onClick={() => {
                      setEditing(editing === p.id ? null : p.id);
                      setKey('');
                    }}
                  >
                    <KeyRound size={15} />
                  </Button>
                )}
                <Switch
                  label={t('marketData.use', { name: p.name })}
                  checked={p.on}
                  disabled={busy || (p.needsKey && !p.hasKey)}
                  onChange={on => toggle(p.id, on)}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
      {list && error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
