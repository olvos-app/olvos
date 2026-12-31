// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sources: guided setup of a new source, its keys or its bank sign-in.
import '../../i18n/text/sources';

import { AlertCircle, ArrowLeft, Check, ChevronRight, Copy, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useCopy } from '../../app/useCopy';
import { ProviderAvatar } from '../../components/identity/Avatar';
import { Button } from '../../components/ui/primitives/button';
import { SelectField } from '../../components/ui/SelectField';
import { SetupGuide } from '../../components/ui/SetupGuide';
import { Dialog } from '../../components/ui/ui';
import { api } from '../../lib/api';
import { CAPABILITY_LABELS, kindOf, typicalCapabilities } from '../../lib/capabilities.mjs';
import { currencyOptions } from '../../lib/currencies';
import { Catalog } from './Catalog';
import { authLabel, type Connection, type Field, leaveToAuthorize, type Provider, sources } from './shared';

/** Two steps: choose a source, then follow its setup. Bank sign-in leaves Olvos and comes back to Sources. */
export function AddSourceDialog({
  providers,
  initial,
  existing,
  returnUrl,
  onReturnUrl,
  onClose,
  onConnected,
  onManual,
  onPension,
  onCsv,
}: {
  providers: Provider[];
  initial?: Provider;
  /** Editing an existing source: new keys or a new sign-in; its accounts and history stay. */
  existing?: Connection;
  returnUrl: { current: string; local: string };
  onReturnUrl: (v: { current: string; local: string }) => void;
  onClose: () => void;
  onConnected: (c: Connection, next: 'preview' | 'authorize' | 'import') => void;
  onManual: () => void;
  onPension: () => void;
  onCsv: () => void;
}) {
  const { t } = useTranslation('sources');
  const { workspace } = useData();
  const { currency } = usePreferences();
  // The sample workspace can't hold real data: said before any keys are typed.
  const sample = Boolean(workspace?.demo) && !existing;
  const member = useIsMember();
  const [provider, setProvider] = useState<Provider | null>(initial ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [allowed, setAllowed] = useState<string[]>([]);
  const { copied, failed: copyFailed, copy } = useCopy();
  const CALLBACK = returnUrl.current;
  const steps = useMemo(
    () => provider?.auth.steps.map(s => s.replace('{redirectUrl}', CALLBACK)) ?? [],
    [provider, CALLBACK],
  );
  const fileOnly = provider?.auth.type === 'none';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider) return;
    const form = new FormData(event.currentTarget);
    const credentials = Object.fromEntries(provider.auth.fields.map(f => [f.name, form.get(f.name)]));
    setBusy(true);
    setError('');
    setAllowed([]);
    try {
      const connection = await sources<Connection & { next: 'preview' | 'authorize' | 'import' }>('/connect', {
        providerId: provider.id,
        label: form.get('label'),
        credentials,
        ...(fileOnly ? { currency: form.get('currency') } : {}),
        ...(existing ? { connectionId: existing.id } : {}),
      });
      if (connection.next === 'authorize') {
        try {
          const { url } = await sources<{ url: string }>('/authorize', { connectionId: connection.id });
          leaveToAuthorize(url, connection.id);
          return;
        } catch (e) {
          // Don't leave a half-created connection behind; the form keeps what was typed.
          if (!existing) {
            await sources('/remove', { connectionId: connection.id, deleteAccounts: false }).catch(() => {});
          }
          throw e;
        }
      }
      onConnected(connection, connection.next === 'import' ? 'import' : 'preview');
    } catch (e) {
      setError((e as Error).message);
      setAllowed(
        ((e as { data?: { allowedRedirectUrls?: string[] } }).data?.allowedRedirectUrls || []).filter(u =>
          u.startsWith('https://'),
        ),
      );
      setBusy(false);
    }
  }
  async function applyAddress(url: string) {
    try {
      const result = await api<{ redirectUrl: string | null }>('settings', { redirectUrl: url });
      onReturnUrl({ ...returnUrl, current: result.redirectUrl || returnUrl.local });
      setError('');
      setNotice(t('setup.addressSet', { url }));
      setAllowed([]);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!provider) {
    return (
      <Dialog title={t('setup.add')} wide onClose={onClose}>
        <p>{t('setup.addHint')}</p>
        <div style={{ marginTop: 16 }}>
          <Catalog providers={providers} onPick={setProvider} onManual={onManual} onPension={onPension} onCsv={onCsv} />
        </div>
      </Dialog>
    );
  }
  const redirect = provider.auth.type === 'redirect';
  const field = (f: (typeof provider.auth.fields)[number]) => (
    <label key={f.name}>
      {f.label}
      {f.optional ? ` ${t('setup.optional')}` : ''}
      {f.type === 'textarea' ? (
        <textarea name={f.name} required={!f.optional} placeholder={f.placeholder} spellCheck={false} rows={4} />
      ) : (
        <SecretAwareInput field={f} />
      )}
      {f.help && <span className="form-hint">{f.help}</span>}
    </label>
  );
  return (
    <Dialog
      title={
        existing
          ? t('setup.update', { label: existing.label })
          : t(fileOnly ? 'setup.addNamed' : 'setup.connectNamed', { name: provider.name })
      }
      wide
      onClose={onClose}
    >
      {!existing && (
        <button className="text-button" onClick={() => setProvider(null)} style={{ marginBottom: 8 }}>
          <ArrowLeft size={14} />
          {t('setup.all')}
        </button>
      )}
      {sample && (
        <p className="alert note sample-first" role="status">
          <span>{t(member ? 'setup.sampleMember' : 'setup.sample')}</span>
          {!member && (
            <Button
              variant="primary"
              type="button"
              onClick={() => {
                onClose();
                window.dispatchEvent(new Event('olvos:start-own'));
              }}
            >
              {t('setup.startOwn')}
            </Button>
          )}
        </p>
      )}
      {existing && <p className="alert note">{t('setup.updateHint')}</p>}
      <div className="setup-intro">
        <ProviderAvatar name={provider.name} website={provider.website} size={44} />
        <div>
          <p dir="auto">{provider.description}</p>
          <div className="catalog-tags" style={{ marginTop: 8 }}>
            <span className="chip accent">{authLabel(t, provider.auth.type)}</span>
            {provider.provides.map(x => (
              <span className="chip" key={x}>
                {t(`common:capabilities.${x}`, CAPABILITY_LABELS[x] ?? x)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <SourceReach provider={provider} providers={providers} />
      {provider.status === 'beta' && (
        <div className="alert note" role="note" style={{ margin: '10px 0 0' }}>
          <AlertCircle size={16} style={{ flex: 'none' }} />
          <span>{t('setup.beta')}</span>
        </div>
      )}
      {/* The sample can't take a connection: the steps to make one would only lead to a disabled button. */}
      {!sample && (
        <form className="form" onSubmit={submit}>
          {steps.length > 0 && (
            <h3 className="setup-heading">
              {redirect
                ? t('setup.beforeContinue')
                : provider.auth.type === 'public'
                  ? t('setup.whatYouNeed')
                  : fileOnly
                    ? t('setup.getStatement')
                    : t('setup.getKey')}
              <small>{t('setup.steps', { count: steps.length, minutes: Math.max(2, steps.length * 2) })}</small>
            </h3>
          )}
          {steps.length > 0 && (
            <ol className="setup-steps">
              {steps.map((step, i) => (
                <li key={i}>
                  {step.includes(CALLBACK) ? (
                    <>
                      {step.split(CALLBACK)[0]}
                      <code>{CALLBACK}</code>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 26, height: 26 }}
                        aria-label={t('setup.copyRedirect')}
                        onClick={() => void copy(CALLBACK)}
                      >
                        {copied(CALLBACK) ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                      {step.split(CALLBACK)[1]}
                    </>
                  ) : (
                    step
                  )}
                </li>
              ))}
            </ol>
          )}
          {copyFailed && (
            <p className="form-error" role="alert">
              {copyFailed}
            </p>
          )}
          {redirect && <ReturnAddress value={returnUrl} onChange={onReturnUrl} />}
          {provider.docs && (
            <a className="text-button" href={provider.docs} target="_blank" rel="noreferrer">
              {t('setup.guide', { name: provider.name })} <ChevronRight size={13} />
            </a>
          )}
          <label>
            {t('setup.name')}
            <input
              name="label"
              required
              maxLength={80}
              defaultValue={
                existing
                  ? existing.label
                  : provider.category === 'broker'
                    ? t('setup.defaultBroker', { name: provider.name.replace(/\s*\(.*\)$/, '') })
                    : provider.category === 'crypto'
                      ? t('setup.defaultCrypto', { name: provider.name })
                      : ''
              }
              placeholder={kindOf(provider) === 'invest' ? t('setup.examplePortfolio') : t('setup.exampleBank')}
            />
          </label>
          {fileOnly && !existing && (
            <label>
              {t('setup.currency')}
              <SelectField
                label={t('setup.currency')}
                name="currency"
                defaultValue={currency}
                options={currencyOptions()}
              />
              <span className="form-hint">{t('setup.currencyHint')}</span>
            </label>
          )}
          {provider.auth.fields.filter(f => !f.optional).map(field)}
          {provider.auth.fields.some(f => f.optional) && (
            <details className="more-options">
              <summary>{t('setup.more')}</summary>
              {provider.auth.fields.filter(f => f.optional).map(field)}
            </details>
          )}
          {provider.auth.type === 'api-keys' && (
            <label className="check">
              <input type="checkbox" required />
              <span>{t('setup.readOnly')}</span>
            </label>
          )}
          {notice && !error && (
            <div className="alert success" role="status" style={{ margin: 0 }}>
              <Check size={16} />
              <span>{notice}</span>
            </div>
          )}
          {error && (
            <div className="alert error" role="alert" style={{ margin: 0, flexWrap: 'wrap' }}>
              <AlertCircle size={16} style={{ flex: 'none' }} />
              <span style={{ flex: 1, minWidth: 200 }}>{error}</span>
              {allowed.map(url => (
                <Button
                  variant="secondary"
                  type="button"
                  key={url}
                  style={{ marginInlineStart: 0 }}
                  onClick={() => applyAddress(url)}
                >
                  {t('setup.use', { host: new URL(url).host })}
                </Button>
              ))}
            </div>
          )}
          <p className="form-hint">
            <ShieldCheck size={13} style={{ verticalAlign: -2 }} />{' '}
            {redirect
              ? t('setup.privacyRedirect')
              : provider.auth.type === 'public'
                ? t('setup.privacyPublic')
                : fileOnly
                  ? t('setup.privacyFile')
                  : t('setup.privacyKeys')}
          </p>
          <div className="form-actions">
            <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>
              {t('setup.cancel')}
            </Button>
            <Button variant="primary" disabled={busy}>
              {busy
                ? t('setup.connecting')
                : redirect
                  ? t('setup.continueBank')
                  : fileOnly
                    ? t('setup.createImport')
                    : t('setup.connectPreview')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

const MOVEMENTS = ['transactions', 'trades', 'activity', 'history'];

/**
 * What a source brings and how, before any key is typed: how far back it reads, how often it can, how long access
 * lasts, and what others of its kind bring that it doesn't. Only what its code states; nothing when it says nothing.
 */
function SourceReach({ provider, providers }: { provider: Provider; providers: Provider[] }) {
  const { t } = useTranslation('sources');
  const reach = provider.reach ?? {};
  const span = (days: number) =>
    days % 365 === 0 ? t('reach.years', { count: days / 365 }) : t('reach.days', { count: days });
  const lines: string[] = [];
  if (provider.auth.type !== 'none' && !provider.provides.some(p => MOVEMENTS.includes(p))) {
    lines.push(t('reach.balances'));
  }
  if (reach.days) lines.push(t('reach.first', { span: span(reach.days) }));
  if (reach.all) lines.push(t('reach.all'));
  if (reach.perSync) {
    lines.push(
      reach.max
        ? t('reach.perSyncMax', { span: span(reach.perSync), max: span(reach.max) })
        : t('reach.perSync', { span: span(reach.perSync) }),
    );
  }
  if (reach.perDay) lines.push(t('reach.perDay', { count: reach.perDay }));
  if (reach.daily) lines.push(t('reach.daily'));
  if (provider.auth.consentDays) lines.push(t('reach.consent', { span: span(provider.auth.consentDays) }));
  const missing = typicalCapabilities(providers, kindOf(provider)).filter(c => !provider.provides.includes(c));
  if (!lines.length && !missing.length) return null;
  return (
    <ul className="source-reach" aria-label={t('reach.title')}>
      {lines.map(line => (
        <li key={line}>{line}</li>
      ))}
      {missing.length > 0 && (
        <li className="muted">
          {t('reach.missing', {
            list: missing.map(c => t(`common:capabilities.${c}`, CAPABILITY_LABELS[c] ?? c)).join(', '),
          })}
        </li>
      )}
    </ul>
  );
}

/**
 * Where the bank sends you back after sign-in. Local by default; production bank apps need a public https address
 * (an ngrok domain, or a static page that forwards here).
 */
export function ReturnAddress({
  value,
  onChange,
}: {
  value: { current: string; local: string };
  onChange: (v: { current: string; local: string }) => void;
}) {
  const { t } = useTranslation('sources');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value.current === value.local ? '' : value.current);
  const [error, setError] = useState('');
  async function save(next: string) {
    setError('');
    try {
      const result = await api<{ redirectUrl: string | null }>('settings', { redirectUrl: next });
      onChange({ ...value, current: result.redirectUrl || value.local });
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  if (!open) {
    return (
      <p className="form-hint" style={{ marginTop: -6 }}>
        {value.current === value.local ? t('returnAddress.needPublic') : t('returnAddress.usingPublic')}{' '}
        <button
          type="button"
          className="text-button"
          style={{ padding: 0, fontSize: 'inherit' }}
          onClick={() => setOpen(true)}
        >
          {value.current === value.local ? t('returnAddress.set') : t('returnAddress.change')}
        </button>
      </p>
    );
  }
  return (
    <div className="source-instructions">
      <strong>{t('returnAddress.title')}</strong>
      <p>
        <Trans
          t={t}
          i18nKey="returnAddress.explain"
          values={{ domain: '<your-domain>' }}
          components={[<code key="ngrok" />]}
        />{' '}
        <SetupGuide section="connecting-sources" />
      </p>
      <div className="page-actions">
        <input
          aria-label={t('returnAddress.label')}
          style={{ flex: 1, minWidth: 240 }}
          placeholder="https://your-name.ngrok-free.app/api/sources/callback"
          value={draft}
          onChange={e => setDraft(e.target.value)}
        />
        <Button variant="primary" type="button" onClick={() => save(draft)}>
          {t('returnAddress.save')}
        </Button>
        {value.current !== value.local && (
          <Button
            variant="ghost"
            type="button"

            onClick={() => {
              setDraft('');
              void save('');
            }}
          >
            {t('returnAddress.local')}
          </Button>
        )}
      </div>
      {error && (
        <p className="negative" style={{ marginTop: 6 }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** A credential field; secrets are hidden but can be shown to check a paste. */
export function SecretAwareInput({ field: f }: { field: Field }) {
  const { t } = useTranslation('sources');
  const [shown, setShown] = useState(false);
  const input = (
    <input
      name={f.name}
      type={f.type === 'secret' && !shown ? 'password' : 'text'}
      autoComplete={f.type === 'secret' ? 'new-password' : 'off'}
      spellCheck={false}
      required={!f.optional}
      placeholder={f.placeholder}
    />
  );
  if (f.type !== 'secret') return input;
  return (
    <span className="secret-input">
      {input}
      <button
        type="button"
        className="icon-btn"
        aria-label={shown ? t('secret.hide', { label: f.label }) : t('secret.show', { label: f.label })}
        onClick={() => setShown(!shown)}
      >
        {shown ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  );
}
