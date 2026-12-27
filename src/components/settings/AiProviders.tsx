// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → AI assistant: your own provider, by key (sealed on the server, never shown again) or local address.
import '../../i18n/text/assistant';

import { ChevronDown, ExternalLink, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { useRead } from '../../app/useRead';
import { providerName } from '../../lib/aiNames';
import {
  type AiModels,
  type AiProvider,
  type AiProviders as Setup,
  api,
  configureAiProvider,
  enableSignalChat,
  getAiModels,
  getAiProviders,
  getAiProvidersFresh,
  getSignalChat,
  type SignalChat,
} from '../../lib/api';
import { assistantSession, useAssistantSession } from '../../lib/assistantSession';
import { Button } from '../ui/primitives/button';
import { radioGroup } from '../ui/radios';
import { SectionHeading } from '../ui/SectionHeading';
import { SetupGuide } from '../ui/SetupGuide';
import { InfoTip, ReadFailed, Switch } from '../ui/ui';

// Models shown before "more": the one in use and the first few the provider lists.
const SHOWN = 6;

function ProviderRow({
  provider,
  active,
  onChange,
  onOpen,
}: {
  provider: AiProvider;
  active: boolean;
  onChange: (setup: Setup) => void;
  /** Reads the setup again, so a row opened for editing starts from what is saved now. */
  onOpen: () => void;
}) {
  const { t } = useTranslation('assistant');
  const [key, setKey] = useState('');
  const [noKey, setNoKey] = useState(false);
  const [model, setModel] = useState(provider.model);
  const [base, setBase] = useState(provider.base ?? '');
  // The saved model and address the form started from. When a newer setup arrives (another device or tab saved this
  // provider), an untouched form follows it; a form with edits keeps them and says what was saved, so Save never
  // quietly writes an old choice back.
  const saved = { model: provider.model, base: provider.base ?? '' };
  const [from, setFrom] = useState(saved);
  const [elsewhere, setElsewhere] = useState(false);
  if (from.model !== saved.model || from.base !== saved.base) {
    const clean = model === from.model && base === from.base;
    setFrom(saved);
    if (clean) {
      setModel(saved.model);
      setBase(saved.base);
    } else {
      setElsewhere(true);
    }
  }
  const takeSaved = () => {
    setModel(saved.model);
    setBase(saved.base);
    setElsewhere(false);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // How many models are listed: a few, then sixty more with each press.
  const [most, setMost] = useState(SHOWN);
  // What the provider offers, asked once the fields are open (and again after a key or address is saved).
  const read = useRead(
    () => (open ? getAiModels(provider.id) : new Promise<AiModels>(() => {})),
    [open, provider.id, provider.hasKey, provider.base],
  );
  // A provider that couldn't be asked is said to be unreachable, never shown as offering nothing.
  const asked: AiModels | null = read.data ?? (read.failed ? { models: [], reason: 'unreachable' } : null);
  // The last answer is kept once the row closes, so the closed row still names the model and a turned-away key; a new
  // key or address forgets it until the provider is asked again.
  const [kept, setKept] = useState<AiModels | null>(null);
  // A listing that lands while a new key or address is being saved is for the old one: not kept.
  const saving = useRef(false);
  useEffect(() => {
    if (saving.current) return;
    if (read.data) setKept(read.data);
    else if (read.failed) setKept({ models: [], reason: 'unreachable' });
  }, [read.data, read.failed]);
  const offered = asked ?? kept;
  // The saved model stays a choice even when the provider no longer lists it; the one in use leads the list.
  const chosen = model || provider.defaultModel;
  // The saved one leads; choosing another doesn't move the list under the pointer or the arrow keys.
  const inUse = provider.model || provider.defaultModel;
  const offeredModels = offered?.models ?? [];
  const choices: AiModels['models'] = [
    ...(chosen && !offeredModels.some(c => c.id === chosen) && !provider.local ? [{ id: chosen, name: chosen }] : []),
    ...offeredModels,
  ].sort((x, y) => Number(y.id === inUse) - Number(x.id === inUse));
  const matching = query.trim()
    ? choices.filter(c => `${c.name} ${c.id}`.toLowerCase().includes(query.trim().toLowerCase()))
    : choices;
  const shown = matching.slice(0, query.trim() ? Math.max(most, 60) : most);
  const models = radioGroup(
    shown.map(c => c.id),
    chosen,
    setModel,
  );
  const fields = `ai-provider-${provider.id}`;
  const run = async (input: Parameters<typeof configureAiProvider>[0], close = false) => {
    setBusy(true);
    setError('');
    if ('key' in input || 'base' in input) setKept(null);
    saving.current = true;
    try {
      const next = await configureAiProvider(input);
      // What this form just saved is where it starts from now, not a change made elsewhere.
      const mine = next.providers.find(p => p.id === provider.id);
      if (mine) setFrom({ model: mine.model, base: mine.base ?? '' });
      if (mine && 'model' in input) setModel(mine.model);
      if (mine && 'base' in input) setBase(mine.base ?? '');
      setElsewhere(false);
      onChange(next);
      setKey('');
      if (close) setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <li className="ai-provider">
      <div className="ai-provider-head">
        {/* The model it answers with, by its listed name where known, so a closed row says what is in use. */}
        <span className="ai-provider-name">
          <strong>{providerName(t, provider)}</strong>
          {provider.ready && <small className="muted">{offeredModels.find(m => m.id === inUse)?.name ?? inUse}</small>}
        </span>
        {/* Default is a role, not a state: a key the provider turned away is said beside it too. Set up is all a
            saved key proves until the provider is asked (when the row is opened). */}
        {active && <span className="chip on">{t('settings.inUse')}</span>}
        {provider.ready &&
          (offered?.reason === 'refused' ? (
            <span className="chip warn">{t('settings.keyRefused')}</span>
          ) : (
            !active && <span className="chip">{t('settings.ready')}</span>
          ))}
        <span className="ai-provider-buttons">
          {!active && provider.ready && (
            <Button variant="secondary" disabled={busy} onClick={() => void run({ id: provider.id, active: true })}>
              {t('settings.use')}
            </Button>
          )}
          <Button
            variant="ghost"
            aria-expanded={open}
            aria-controls={fields}
            onClick={() => {
              if (!open) onOpen();
              setOpen(o => !o);
            }}
          >
            {provider.ready ? t('settings.edit') : t('settings.setUp')}
            <ChevronDown size={14} aria-hidden className={open ? 'flip' : undefined} />
          </Button>
        </span>
      </div>
      {open && (
        <form
          id={fields}
          className="ai-provider-fields"
          onSubmit={e => {
            e.preventDefault();
            // No key saved and none typed: said beside the field, and the form stays open.
            if (provider.needsKey && !provider.hasKey && !key.trim()) {
              setNoKey(true);
              return;
            }
            void run(
              {
                id: provider.id,
                model,
                ...(provider.base !== null ? { base } : {}),
                ...(provider.needsKey && key.trim() ? { key } : {}),
              },
              true,
            );
          }}
        >
          {elsewhere && (
            <p className="alert note" role="status">
              <span>
                {t('settings.savedElsewhere', {
                  model:
                    offered?.models.find(m => m.id === saved.model)?.name ?? (saved.model || provider.defaultModel),
                })}
              </span>{' '}
              <button type="button" className="text-button" onClick={takeSaved}>
                {t('settings.useSaved')}
              </button>
            </p>
          )}
          {provider.needsKey && (
            <label>
              <span>{t('settings.key', { name: providerName(t, provider) })}</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={key}
                placeholder={provider.hasKey ? t('settings.keySaved') : ''}
                aria-invalid={noKey || undefined}
                aria-describedby={noKey ? `${fields}-key-error` : undefined}
                onChange={e => {
                  setKey(e.target.value);
                  setNoKey(false);
                }}
              />
              {noKey && (
                <small className="form-error" id={`${fields}-key-error`} role="alert">
                  {t('settings.keyNeeded')}
                </small>
              )}
            </label>
          )}
          {provider.base !== null && (
            <label>
              <span>{t('settings.base')}</span>
              <input value={base} onChange={e => setBase(e.target.value)} placeholder={t('settings.basePlaceholder')} />
            </label>
          )}
          {/* The model is chosen from what the provider offers, never typed; only a provider on the person's own
              machine, whose models can't always be listed, takes a typed name. */}
          {choices.length > 0 ? (
            <fieldset className="ai-models">
              <legend>{t('settings.model')}</legend>
              {choices.length > SHOWN && (
                <label className="search">
                  <Search size={15} />
                  <input
                    aria-label={t('settings.findModel')}
                    placeholder={t('settings.findModel')}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    // Enter here only searches: it must not save the half-made choice.
                    onKeyDown={e => e.key === 'Enter' && e.preventDefault()}
                  />
                </label>
              )}
              <div
                className="ai-model-choices"
                role="radiogroup"
                aria-label={t('settings.model')}
                onKeyDown={models.onKeyDown}
              >
                {shown.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={chosen === c.id}
                    tabIndex={models.tabIndex(c.id)}
                    className={`ai-model${chosen === c.id ? ' on' : ''}`}
                    onClick={() => setModel(c.id)}
                  >
                    <strong>{c.name}</strong>
                    {c.name !== c.id && <small>{c.id}</small>}
                    {c.keptDays && (
                      <small className="ai-model-keeps">{t('settings.modelKeeps', { count: c.keptDays })}</small>
                    )}
                  </button>
                ))}
              </div>
              {matching.length > shown.length && (
                <button type="button" className="text-button" onClick={() => setMost(shown.length + 60)}>
                  {t('settings.moreModels', { count: matching.length - shown.length })}
                </button>
              )}
              {(offered?.reason === 'refused' || offered?.reason === 'unreachable') && (
                <small className="muted">{t(`settings.listed.${offered.reason}`)}</small>
              )}
            </fieldset>
          ) : provider.local ? (
            <label>
              <span>{t('settings.model')}</span>
              <input value={model} onChange={e => setModel(e.target.value)} placeholder={provider.defaultModel} />
              <small className="muted">
                {offered?.reason ? t(`settings.noModels.${offered.reason}`) : t('settings.modelHint')}
              </small>
            </label>
          ) : (
            <p className="muted ai-models-wait">
              {offered ? t(`settings.noModels.${offered.reason ?? 'key'}`) : t('settings.loadingModels')}
            </p>
          )}
          <div className="ai-provider-actions">
            {provider.keyUrl && (
              <a href={provider.keyUrl} target="_blank" rel="noreferrer noopener">
                {t('settings.getKey')} <ExternalLink size={12} aria-hidden />
              </a>
            )}
            {provider.hasKey && (
              <Button
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => void run({ id: provider.id, key: null })}
              >
                {t('settings.removeKey')}
              </Button>
            )}
            {/* The panel's own action: filled, as the grey of a secondary button disappears on the panel's grey. */}
            <Button variant="primary" type="submit" disabled={busy}>
              {t('settings.save')}
            </Button>
          </div>
        </form>
      )}
      {/* Outside the form: Use fails with the row closed too. */}
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

type Sorting = {
  enabled: boolean;
  available: boolean;
  provider: { id: string; name: string; key: string; host: string | null; local: boolean } | null;
  learned: number;
};
const rank = (setup: Setup, p: AiProvider) => (setup.active === p.id ? 2 : p.ready ? 1 : 0);

export function AiProviders() {
  const { t } = useTranslation('assistant');
  const [setup, setSetup] = useState<Setup | null>(null);
  const [failed, setFailed] = useState(false);
  // Each read and each saved answer takes a number when it is asked for or lands; a read asked for before the newest
  // accepted setup never replaces it, so a slow read can't bring back what a save already changed.
  const asked = useRef(0);
  const accepted = useRef(0);
  const accept = (ticket: number, next: Setup) => {
    if (ticket < accepted.current) return;
    accepted.current = ticket;
    setFailed(false);
    setSetup(next);
  };
  const read = (fresh: boolean) => {
    const ticket = ++asked.current;
    void (fresh ? getAiProvidersFresh() : getAiProviders()).then(
      next => accept(ticket, next),
      () => !fresh && setFailed(true),
    );
  };
  const saved = (next: Setup) => accept(++asked.current, next);
  const session = useAssistantSession();
  // Sorting new transactions with the provider: off until switched on here, and only for the provider named.
  const [sorting, setSorting] = useState<Sorting | null>(null);
  const [sortingError, setSortingError] = useState('');
  // Read again whenever where a question would go changes: the default, its address, model or key.
  const inUse = setup?.providers.find(p => p.id === setup.active);
  useEffect(() => {
    api<Sorting>('categories/auto', {})
      .then(setSorting)
      .catch(() => setSorting(null));
  }, [setup?.active, inUse?.base, inUse?.model, inUse?.hasKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once on opening; `read` only uses refs and setters
  useEffect(() => read(false), []);
  // Asking from Signal (the admin's to turn on; a member never gets an answer, so it isn't shown).
  const [signal, setSignal] = useState<SignalChat | null>(null);
  const [signalError, setSignalError] = useState('');
  useEffect(() => {
    void getSignalChat()
      .then(setSignal)
      .catch(() => setSignal(null));
  }, []);
  return (
    <section className="card settings-card" aria-labelledby="ai-title">
      <SectionHeading id="ai-title">{t('settings.title')}</SectionHeading>
      <p className="muted">{t('settings.hint')}</p>
      <div className="setting-row">
        <div>
          <strong>{t('panel.button')}</strong>
          <p>{t('panel.buttonHint')}</p>
        </div>
        <div className="setting-control">
          <Switch label={t('panel.button')} checked={session.button} onChange={assistantSession.setButton} />
        </div>
      </div>
      {sorting && (
        <div className="setting-row">
          <div>
            <strong>{t('sorting.title')}</strong>
            <p>
              {sorting.available && sorting.provider
                ? t('sorting.hint', {
                    // A provider's own name says where it runs only at its usual place; elsewhere, its address.
                    provider:
                      sorting.provider.host && !sorting.provider.local
                        ? sorting.provider.host
                        : providerName(t, sorting.provider),
                  })
                : t('sorting.needsProvider')}
            </p>
            {sorting.learned > 0 && (
              <p>
                {t('sorting.learned', { count: sorting.learned })}{' '}
                <button
                  type="button"
                  className="link-quiet"
                  onClick={() =>
                    void api<Sorting>('categories/auto/forget', {})
                      .then(next => {
                        setSorting(next);
                        setSortingError('');
                      })
                      .catch((e: Error) => setSortingError(e.message))
                  }
                >
                  {t('sorting.forget')}
                </button>
              </p>
            )}
            {sortingError && (
              <p className="alert error" role="alert">
                {sortingError}
              </p>
            )}
          </div>
          <div className="setting-control">
            <Switch
              label={t('sorting.title')}
              checked={sorting.enabled}
              disabled={!sorting.available}
              onChange={enabled =>
                // The destination shown here goes with the choice: the server refuses it if another is now in use.
                void api<Sorting>('categories/auto/enable', { enabled, destination: sorting.provider?.key })
                  .then(next => {
                    setSorting(next);
                    setSortingError('');
                  })
                  .catch((e: Error) => {
                    setSortingError(e.message);
                    void api<Sorting>('categories/auto', {})
                      .then(setSorting)
                      .catch(() => {});
                  })
              }
            />
          </div>
        </div>
      )}
      {failed && !setup && (
        <ReadFailed
          what={t('settings.readWhat')}
          onRetry={() => {
            setFailed(false);
            read(false);
          }}
        />
      )}
      {setup && (
        <ul className="ai-providers">
          {/* The ones already set up first, the default on top; the rest are one line each until opened. */}
          {[...setup.providers]
            .sort((a, b) => rank(setup, b) - rank(setup, a))
            .map(p => (
              <ProviderRow
                key={p.id}
                provider={p}
                active={setup.active === p.id}
                onChange={saved}
                onOpen={() => read(true)}
              />
            ))}
        </ul>
      )}
      {/* Asking from Signal is optional and set up on the host: after the providers it needs. */}
      {signal && (
        <div className="setting-row">
          <div>
            <strong>
              {t('signal.title')} <InfoTip label={t('signal.title')}>{t('signal.hint')}</InfoTip>
            </strong>
            {signal.configured ? (
              <p>
                {t('signal.status', { host: signal.host, count: signal.allowed })}{' '}
                {signal.enabled && t('signal.newHint')}
              </p>
            ) : (
              <p>
                {t('signal.notSetUp')} <SetupGuide section="asking-from-signal-optional" />
              </p>
            )}
            {signal.enabled && signal.lastAnswer && (
              <p className="muted">
                {t('signal.lastAnswer', {
                  when: new Date(signal.lastAnswer).toLocaleString(appLocale(), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                })}
              </p>
            )}
            {signal.enabled && signal.lastError && (
              <p className="alert error">{t(`signal.errors.${signal.lastError}`)}</p>
            )}
            {signalError && (
              <p className="alert error" role="alert">
                {signalError}
              </p>
            )}
          </div>
          {signal.configured && (
            <div className="setting-control">
              <Switch
                label={t('signal.title')}
                checked={signal.enabled}
                onChange={enabled =>
                  void enableSignalChat(enabled)
                    .then(next => {
                      setSignal(next);
                      setSignalError('');
                    })
                    .catch((e: Error) => setSignalError(e.message))
                }
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
