// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Sign-in gate. When password or OIDC sign-in is enabled (optionally OLVOS_2FA=totp after a password),
// nothing of the app loads until the session is complete. With sign-in off, this renders the app as is.
import '../i18n/text/auth';

import { AlertCircle, Check, Copy, Download, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { renderSVG } from 'uqr';

import { Logo } from '../components/identity/Logo';
import { Button, buttonVariants } from '../components/ui/primitives/button';
import { api, askServer, readNow, saveFile, signedInAs } from '../lib/api';
import { cn } from '../lib/cn';
import { localNetworkBlocked } from '../lib/localnetwork';
import { APP, APP_API_LEVEL, serverAddress, serverUrl, setServerAddress, tidyAddress } from '../lib/server';
import { clearDrafts, forgetKept, keptFor } from './preferences';
import { Release } from './Release';
import { useCopy } from './useCopy';

export type AuthStatus = {
  enabled: boolean;
  signedIn: boolean;
  twoFactor?: boolean;
  password?: boolean;
  oidc?: { label: string; issuerHost?: string; allowed?: string[] } | null;
  step?: 'password' | 'code' | 'enroll' | null;
  recoveryCodesLeft?: number;
  /** The API level this server speaks (server/access/auth.mjs). */
  apiLevel?: number;
  /** Who is signed in: the household's admin, or a member by name. */
  person?: { id: string; role: 'admin' | 'member'; name: string | null };
};
type Auth = { status: AuthStatus; refresh: () => Promise<void>; signOut: (everywhere?: boolean) => Promise<void> };
const Context = createContext<Auth | null>(null);

export function useAuth() {
  const value = useContext(Context);
  if (!value) throw Error('Auth provider is missing.'); // convention: allow text
  return value;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation('auth');
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [error, setError] = useState('');
  // Android keeps the app from the server at home until the person allows it: said instead of a plain "no answer".
  const [blocked, setBlocked] = useState(false);
  // A slow server (far away, waking up) shows it is being reached; a quick one never flashes that.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (status || error) return;
    const timer = window.setTimeout(() => setSlow(true), 600);
    return () => clearTimeout(timer);
  }, [status, error]);
  // The phone app has no server of its own: until the person has named theirs, there is nothing to ask.
  const [address, setAddress] = useState(serverAddress);
  // Each ask belongs to the server it was sent to: an answer that arrives after another server was chosen is dropped.
  const asking = useRef(0);
  // Tabs share one session: what this one finds out about it, the others look into.
  const tabs = useRef<BroadcastChannel | null>(null);
  const told = useRef<string | null | undefined>(undefined);
  const tell = (id: string | null) => {
    told.current = id;
    tabs.current?.postMessage(id);
  };
  const refresh = useCallback(async () => {
    if (APP && !serverAddress()) return;
    const ticket = ++asking.current;
    try {
      if (APP) setBlocked(await localNetworkBlocked(serverAddress()));
      const answer = await readNow<AuthStatus>('auth/status');
      if (ticket !== asking.current) return;
      const id = answer.signedIn ? (answer.person?.id ?? null) : null;
      // Someone else than this page was opened for (signed in after them here, or in another tab): everything it holds,
      // on screen or in memory, is dropped with the page.
      if (id && signedInAs(id)) {
        clearDrafts();
        setStatus(null);
        window.location.reload();
        return;
      }
      // Signed out while this page wasn't looking: whoever signs in next never finds the last person's typing.
      if (answer.enabled && !answer.signedIn) clearDrafts();
      // The planning figures and choices kept here are read only for the person they were kept for.
      await keptFor(id, answer.enabled);
      if (ticket !== asking.current) return;
      setStatus(answer);
      if (answer.enabled) tell(id);
      setError('');
    } catch (e) {
      if (ticket === asking.current) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const again = () => void refresh();
    const shown = () => document.visibilityState === 'visible' && again();
    // Back from the browser's memory, the page missed what other tabs said meanwhile.
    const back = (event: PageTransitionEvent) => event.persisted && again();
    if (!APP) {
      tabs.current = new BroadcastChannel('olvos-session');
      tabs.current.onmessage = event => event.data !== told.current && again();
      document.addEventListener('visibilitychange', shown);
      window.addEventListener('pageshow', back);
    }
    window.addEventListener('olvos:person-changed', again);
    void refresh();
    // Any API call that finds the session gone (expired, signed out elsewhere) comes back here.
    // Drafts go too: whoever signs in next never finds the last person's typing.
    const onSignedOut = () => {
      clearDrafts();
      void refresh();
    };
    window.addEventListener('olvos:signed-out', onSignedOut);
    // Opened without a connection: try again by itself once the device is back online.
    const onOnline = () => void refresh();
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('olvos:signed-out', onSignedOut);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('olvos:person-changed', again);
      document.removeEventListener('visibilitychange', shown);
      window.removeEventListener('pageshow', back);
      tabs.current?.close();
      tabs.current = null;
    };
  }, [refresh]);

  async function signOut(everywhere = false) {
    try {
      await api(everywhere ? 'auth/logout-everywhere' : 'auth/logout', {});
    } catch (e) {
      // Still signed in, so it is said: walking away from a shared computer relies on this.
      window.dispatchEvent(
        new CustomEvent('olvos:notice', { detail: t('signOutFailed', { reason: (e as Error).message }) }),
      );
      return;
    }
    // Nothing typed for this person waits for the next one, nor their planning figures and choices: the server keeps
    // what was saved, and it comes back when they sign in again.
    clearDrafts();
    forgetKept();
    window.location.hash = '';
    await refresh();
  }

  // Naming another server forgets this one and its session, and starts again from the address.
  const another = () => {
    asking.current++;
    // What was typed for one server never reaches another.
    clearDrafts();
    setServerAddress(null);
    setStatus(null);
    setError('');
    setAddress('');
  };
  if (APP && !address) {
    return (
      <Connect
        onDone={() => {
          setAddress(serverAddress());
          void refresh();
        }}
      />
    );
  }
  if (!status) {
    return (
      <div className="auth-screen">
        {error ? (
          <div className="auth-card">
            <Logo size={34} />
            <p className="auth-error" role="alert">
              <AlertCircle size={16} /> {blocked ? t('app.localBlocked') : t('unreachable', { error })}
            </p>
            <Button variant="primary" size="lg" onClick={() => void refresh()}>
              {t('tryAgain')}
            </Button>
            {APP && (
              <button className="text-button" onClick={another}>
                {t('app.another')}
              </button>
            )}
          </div>
        ) : slow ? (
          <div className="auth-card" role="status">
            <Logo size={34} />
            <p className="muted">{t('connecting')}</p>
            {APP && (
              <button className="text-button" onClick={another}>
                {t('app.another')}
              </button>
            )}
          </div>
        ) : null}
      </div>
    );
  }
  // The phone app and a server that speak different levels: nothing is offered, so nothing is saved that either would
  // misread; it says which one to update. Looked at on every check, not only when the server was first named.
  if (APP && status.apiLevel !== APP_API_LEVEL) {
    return (
      <div className="auth-screen">
        <div className="auth-card" role="main">
          <Logo size={34} />
          <p className="auth-error" role="alert">
            <AlertCircle size={16} /> {t((status.apiLevel ?? 0) > APP_API_LEVEL ? 'app.newer' : 'app.older')}
          </p>
          <Button variant="primary" size="lg" onClick={() => void refresh()}>
            {t('tryAgain')}
          </Button>
          <button className="text-button" onClick={another}>
            {t('app.another')}
          </button>
        </div>
      </div>
    );
  }
  if (status.enabled && !status.signedIn) {
    return <SignIn status={status} onDone={refresh} onAnother={APP ? another : undefined} />;
  }
  return <Context value={{ status, refresh, signOut }}>{children}</Context>;
}

/** What the phone app calls this device in the list of where a person is signed in: its model, or its kind. */
function deviceLabel() {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return 'iPhone'; // convention: allow text
  if (/iPad/.test(agent)) return 'iPad'; // convention: allow text
  const model = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(agent)?.[1]?.trim();
  return model && model !== 'K' ? model : 'Android phone'; // convention: allow text
}

/** The phone app's first screen: the address of the person's own server, checked before it is kept. */
function Connect({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('auth');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asking = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const address = tidyAddress(typed);
  useEffect(() => () => asking.current?.abort(), []);
  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!address) return setError(t('app.invalid'));
    const ask = new AbortController();
    asking.current = ask;
    setBusy(true);
    setError('');
    try {
      const blocked = await localNetworkBlocked(address);
      if (ask.signal.aborted) return;
      const answer = await askServer(address, ask.signal);
      // Cancelled meanwhile: the form is already back, and nothing is said.
      if (ask.signal.aborted) return;
      // No answer, or one this app may not read: the address is wrong, or the server doesn't let the app in.
      if (blocked && (!answer || answer === 'slow')) return setError(t('app.localBlocked'));
      if (answer === 'slow') return setError(t('app.slow'));
      if (!answer) return setError(t('app.noAnswer'));
      if (answer.status === 403) return setError(t('app.refused'));
      const status = answer.data as { apiLevel?: unknown; enabled?: unknown } | null;
      if (!answer.ok || typeof status?.apiLevel !== 'number') return setError(t('app.older'));
      if (status.apiLevel !== APP_API_LEVEL) {
        return setError(t(status.apiLevel > APP_API_LEVEL ? 'app.newer' : 'app.older'));
      }
      if (status.enabled !== true) return setError(t('app.signInOff'));
      setServerAddress(address);
      onDone();
    } finally {
      if (asking.current === ask) {
        asking.current = null;
        setBusy(false);
      }
    }
  }
  /** Stops waiting, and puts the address back to be corrected. */
  function cancel() {
    asking.current?.abort();
    asking.current = null;
    setBusy(false);
    setError('');
    field.current?.focus();
  }
  return (
    <div className="auth-screen">
      <div className="auth-card" role="main">
        <Logo size={34} />
        <form className="auth-form" onSubmit={event => void connect(event)}>
          <h1>{t('app.title')}</h1>
          <p>{t('app.intro')}</p>
          <label>
            {t('app.address')}
            <input
              ref={field}
              name="address"
              // A plain field: an address typed without https:// is tidied here, not refused by the browser.
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('app.example')}
              value={typed}
              onChange={event => setTyped(event.target.value)}
              required
            />
          </label>
          {address?.startsWith('http://') && <p className="auth-note">{t('app.insecure')}</p>}
          <Button variant="primary" size="lg" disabled={busy}>
            {busy ? t('app.connecting') : t('app.connect')}
          </Button>
          {busy && (
            <Button variant="secondary" size="lg" type="button" onClick={cancel}>
              {t('app.cancel')}
            </Button>
          )}
        </form>
        {error && (
          <p className="auth-error" role="alert">
            <AlertCircle size={16} /> {error}
          </p>
        )}
      </div>
      <p className="auth-foot">
        <ShieldCheck size={14} /> {t('app.foot')}
      </p>
    </div>
  );
}

function SignIn({
  status,
  onDone,
  onAnother,
}: {
  status: AuthStatus;
  onDone: () => Promise<void>;
  onAnother?: () => void;
}) {
  const { t } = useTranslation('auth');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() =>
    new URLSearchParams(window.location.search).get('oidc') === 'failed' ? t('ssoFailed') : '',
  );
  const [recovery, setRecovery] = useState<string[] | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Which form shows follows the address, so the browser's Back (and the phone's) returns to the password.
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const follow = () => setHash(window.location.hash);
    window.addEventListener('hashchange', follow);
    window.addEventListener('popstate', follow);
    return () => {
      window.removeEventListener('hashchange', follow);
      window.removeEventListener('popstate', follow);
    };
  }, []);
  const open = (to: string) => {
    window.location.hash = to;
    setHash(to);
  };
  // An invite link (#/invite/<token>) asks a new member for their password instead of signing in.
  const invite = /^#\/invite\/([\w-]+)/.exec(hash)?.[1] ?? null;
  // A beneficiary's release code (#/release) instead of a sign-in.
  const release = hash.startsWith('#/release');
  let body: ReactNode;
  if (release && status.step === 'password') {
    body = <Release onBack={() => open('')} />;
  } else if (recovery) {
    body = <RecoveryCodes codes={recovery} onContinue={() => void onDone()} />;
  } else if (invite && status.step === 'password') {
    body = <Invite key={invite} token={invite} busy={busy} run={run} onDone={onDone} onBack={() => open('')} />;
  } else if (status.step === 'enroll') {
    body = <Enroll busy={busy} run={run} onCodes={setRecovery} />;
  } else if (status.step === 'code') {
    body = <Code busy={busy} run={run} onDone={onDone} />;
  } else {
    body = (
      <>
        {status.oidc && !APP && (
          <a
            className={cn(buttonVariants({ variant: 'primary', size: 'lg' }), 'auth-sso')}
            data-variant="primary"
            href={serverUrl('/api/auth/oidc/start')}
          >
            <ShieldCheck size={18} /> {status.oidc.label}
          </a>
        )}
        {status.password !== false && <Password busy={busy} run={run} onDone={onDone} />}
        {APP && status.password === false && <p className="auth-note">{t('app.noSso')}</p>}
        <button type="button" className="text-button auth-release" onClick={() => open('#/release')}>
          {t('release.link')}
        </button>
      </>
    );
  }

  return (
    <div className="auth-screen">
      <div className="auth-card" role="main">
        <Logo size={34} />
        {body}
        {error && (
          <p className="auth-error" role="alert">
            <AlertCircle size={16} /> {error}
          </p>
        )}
      </div>
      {onAnother && (
        <button className="text-button auth-another" onClick={onAnother}>
          {t('app.another')}, {serverAddress().replace(/^https?:\/\//, '')}
        </button>
      )}
      <p className="auth-foot">
        <ShieldCheck size={14} /> {t('foot')}
      </p>
    </div>
  );
}

type Run = (action: () => Promise<unknown>) => Promise<void>;

/** A new member's first visit: who the invite is for, and the password they choose. */
function Invite({
  token,
  busy,
  run,
  onDone,
  onBack,
}: {
  token: string;
  busy: boolean;
  run: Run;
  onDone: () => Promise<void>;
  onBack: () => void;
}) {
  const { t } = useTranslation('auth');
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    api<{ name: string }>('auth/invite', { token })
      .then(found => setName(found.name))
      .catch((e: Error) => setProblem(e.message));
  }, [token]);
  if (problem) {
    return (
      <div className="auth-form">
        <h1>{t('inviteGone')}</h1>
        <p className="auth-error" role="alert">
          <AlertCircle size={16} /> {problem}
        </p>
        <Button variant="secondary" size="lg" onClick={onBack}>
          {t('toSignIn')}
        </Button>
      </div>
    );
  }
  return (
    <form
      className="auth-form"
      onSubmit={e => {
        e.preventDefault();
        const password = value(e, 'password');
        if (password !== value(e, 'again')) {
          setProblem('');
          void run(async () => {
            throw Error(t('passwordsDiffer'));
          });
          return;
        }
        void run(async () => {
          await api('auth/invite/accept', { token, password });
          window.location.hash = '';
          await onDone();
        });
      }}
    >
      <h1>{name ? t('inviteWelcome', { name }) : t('inviteTitle')}</h1>
      <p>{t('inviteIntro')}</p>
      <label>
        {t('newPassword')}
        <input name="password" type="password" autoComplete="new-password" minLength={12} required autoFocus />
      </label>
      <label>
        {t('passwordAgain')}
        <input name="again" type="password" autoComplete="new-password" minLength={12} required />
      </label>
      <small className="muted">{t('passwordHint')}</small>
      <Button variant="primary" size="lg" disabled={busy || !name}>
        {t('join')}
      </Button>
    </form>
  );
}
const value = (e: FormEvent<HTMLFormElement>, name: string) => String(new FormData(e.currentTarget).get(name) || '');

function Password({ busy, run, onDone }: { busy: boolean; run: Run; onDone: () => Promise<void> }) {
  const { t } = useTranslation('auth');
  return (
    <form
      className="auth-form"
      onSubmit={e => {
        e.preventDefault();
        const password = value(e, 'password');
        void run(async () => {
          await api('auth/login', APP ? { password, device: deviceLabel() } : { password });
          await onDone();
        });
      }}
    >
      <h1>{t('welcome')}</h1>
      <p>{t('enterPassword')}</p>
      <label>
        {t('password')}
        <input name="password" type="password" autoComplete="current-password" required autoFocus />
      </label>
      <Button variant="primary" size="lg" disabled={busy}>
        {busy ? t('signingIn') : t('signIn')}
      </Button>
    </form>
  );
}

function Code({ busy, run, onDone }: { busy: boolean; run: Run; onDone: () => Promise<void> }) {
  const { t } = useTranslation('auth');
  const [useRecovery, setUseRecovery] = useState(false);
  return (
    <form
      className="auth-form"
      onSubmit={e => {
        e.preventDefault();
        const code = value(e, 'code');
        void run(async () => {
          await api('auth/verify', { code });
          await onDone();
        });
      }}
    >
      <h1>{useRecovery ? t('recoveryTitle') : t('twoFactorTitle')}</h1>
      <p>{useRecovery ? t('recoveryOnce') : t('enterCode')}</p>
      <label>
        {useRecovery ? t('recoveryCode') : t('code')}
        {useRecovery ? (
          <input
            key="recovery"
            name="code"
            autoComplete="off"
            spellCheck={false}
            placeholder="xxxxx-xxxxx"
            required
            autoFocus
          />
        ) : (
          <input
            key="code"
            name="code"
            className="code-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="123456"
            required
            autoFocus
          />
        )}
      </label>
      <Button variant="primary" size="lg" disabled={busy}>
        {busy ? t('checking') : t('continue')}
      </Button>
      <button type="button" className="text-button" onClick={() => setUseRecovery(!useRecovery)}>
        {useRecovery ? (
          <>
            <Smartphone size={14} /> {t('useApp')}
          </>
        ) : (
          <>
            <KeyRound size={14} /> {t('lostPhone')}
          </>
        )}
      </button>
    </form>
  );
}

function Enroll({ busy, run, onCodes }: { busy: boolean; run: Run; onCodes: (codes: string[]) => void }) {
  const { t } = useTranslation('auth');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const { copied, failed, copy } = useCopy();
  useEffect(() => {
    void run(async () => setSetup(await api('auth/enroll', {})));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const qr = setup ? `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(setup.uri, { border: 1 }))}` : '';
  return (
    <form
      className="auth-form"
      onSubmit={e => {
        e.preventDefault();
        const code = value(e, 'code');
        void run(async () =>
          onCodes((await api<{ recoveryCodes: string[] }>('auth/enroll/confirm', { code })).recoveryCodes),
        );
      }}
    >
      <h1>{t('enrollTitle')}</h1>
      <p>{t('enrollIntro')}</p>
      <ol className="auth-steps">
        <li>{t('scan')}</li>
        <li>{t('enterShown')}</li>
      </ol>
      <div className="qr">
        {setup ? <img src={qr} alt={t('qrAlt')} width={176} height={176} /> : <span>{t('preparing')}</span>}
      </div>
      {setup && (
        <button
          type="button"
          className="secret-chip"
          title={t('copyKey')}
          onClick={() => {
            void copy(setup.secret);
          }}
        >
          <code>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
          {copied(setup.secret) ? <Check size={14} /> : <Copy size={14} />}
        </button>
      )}
      {failed && (
        <p className="form-error" role="alert">
          {failed}
        </p>
      )}
      <label>
        {t('codeFromApp')}
        <input
          name="code"
          className="code-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          placeholder="123456"
          required
        />
      </label>
      <Button variant="primary" size="lg" disabled={busy || !setup}>
        {busy ? t('checking') : t('turnOn')}
      </Button>
    </form>
  );
}

/**
 * Whether the person signed in is a household member, not its admin: what belongs to the whole server (starting your own
 * data over the sample, category rules, where alerts go) is the admin's.
 */
export const useIsMember = () => useAuth().status.person?.role === 'member';

export function RecoveryCodes({ codes, onContinue }: { codes: string[]; onContinue: () => void }) {
  const { t } = useTranslation('auth');
  const [saved, setSaved] = useState(false);
  const { failed, copy } = useCopy();
  const text = `${t('recoveryFile')}\n\n${codes.join('\n')}\n`;
  return (
    <div className="auth-form">
      <h1>{t('saveTitle')}</h1>
      <p>{t('saveIntro')}</p>
      <ul className="recovery-codes">
        {codes.map(c => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
        <Button
          variant="secondary"
          type="button"

          onClick={() => {
            void copy(text).then(done => done && setSaved(true));
          }}
        >
          <Copy size={15} /> {t('copy')}
        </Button>
        <Button
          variant="secondary"
          type="button"

          onClick={() => {
            // Only a file that was written counts: Continue stays held until the codes are kept somewhere.
            void saveFile('olvos-recovery-codes.txt', text, 'text/plain').then(
              () => setSaved(true),
              () => {},
            );
          }}
        >
          <Download size={15} /> {t('download')}
        </Button>
      </div>
      {failed && (
        <p className="form-error" role="alert">
          {failed}
        </p>
      )}
      <label className="check">
        <input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />
        <span>{t('saved')}</span>
      </label>
      <Button variant="primary" size="lg" disabled={!saved} onClick={onContinue}>
        {t('continue')}
      </Button>
    </div>
  );
}
