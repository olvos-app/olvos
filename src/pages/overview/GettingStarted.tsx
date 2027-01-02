// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// First-run guidance: the welcome screen and the getting-started checklist.
import '../../i18n/text/welcome';

import { Check, ChevronRight, FileUp, Landmark, LineChart, PencilLine, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { AccountDialog } from '../../components/accounts/AccountDialog';
import { LogoMark } from '../../components/identity/Logo';
import { CurrencySelect } from '../../components/ui/CurrencySelect';
import { api } from '../../lib/api';
import { CAPABILITY_LABELS, typicalCapabilities } from '../../lib/capabilities.mjs';

const DISMISSED = 'olvos-getting-started-dismissed';
/** What a person may want to understand first, and the ways to add what shows it. */
const GOALS = [
  { id: 'spending', ways: ['bank', 'file'] },
  { id: 'investments', ways: ['invest'] },
  { id: 'worth', ways: ['manual'] },
] as const;
/** Opens Sources on the right catalog tab ("Sources?tab=invest"). */
const openSources = (target: string) => {
  const query = target.split('?')[1];
  window.location.hash = `#/sources${query ? `?${query}` : ''}`;
};

function useSteps() {
  const { t } = useTranslation('welcome');
  const { workspace } = useModel();
  const accounts = workspace.accounts;
  return [
    {
      id: 'bank',
      icon: Landmark,
      title: t('steps.bank.title'),
      text: t('steps.bank.text'),
      brief: t('steps.bank.brief'),
      done:
        accounts.some(a => (a.kind === 'Cash' || a.kind === 'Debt') && a.source) || Boolean(workspace.transactionCount),
      page: 'Sources?tab=bank',
    },
    {
      id: 'invest',
      icon: LineChart,
      title: t('steps.invest.title'),
      text: t('steps.invest.text'),
      brief: t('steps.invest.brief'),
      done: accounts.some(a => a.kind === 'Investments' || a.kind === 'Crypto'),
      page: 'Sources?tab=invest',
    },
    {
      id: 'manual',
      icon: PencilLine,
      title: t('steps.manual.title'),
      text: t('steps.manual.text'),
      brief: t('steps.manual.brief'),
      // Kept by hand: no source, or the hand-kept one (holdings typed in).
      done: accounts.some(a => !a.source || a.source.providerId === 'manual'),
      page: 'manual',
    },
  ];
}

type Providers = { category: string; provides: string[] }[];

/** What a first account of each kind brings in: connected kinds per their manifests, a typed one a value, a file
 * transactions. */
function useProvides() {
  // Without the list the options still work, without saying what each brings.
  const providers = useRead(() => api<{ providers: Providers }>('sources').then(data => data.providers), []).data;
  return (id: string): string[] => {
    if (id === 'manual') return ['balances'];
    if (id === 'file') return ['transactions'];
    return providers ? typicalCapabilities(providers, id === 'bank' ? 'bank' : 'invest') : [];
  };
}

function ProvidesChips({ list }: { list: string[] }) {
  const { t } = useTranslation('welcome');
  if (!list.length) return null;
  return (
    <span className="welcome-provides">
      <span className="sr-only">{t('bringsIn')} </span>
      {list.map(c => (
        <span className="chip" key={c}>
          {t(`common:capabilities.${c}`, CAPABILITY_LABELS[c] ?? c)}
        </span>
      ))}
    </span>
  );
}

/** Shown on an empty workspace: pick a currency, then add a first account (or explore sample data). */
export function Welcome() {
  const { t } = useTranslation('welcome');
  const steps = useSteps();
  const provides = useProvides();
  const { loadSample } = useData();
  const { navigate } = useRoute();
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The household's currency, its sample and restoring a backup are the admin's: a member starts from their accounts.
  const member = useIsMember();
  async function exploreSample() {
    setBusy(true);
    setError('');
    try {
      await loadSample();
      // The pressed button is gone with the welcome: start at the top of what took its place.
      window.scrollTo({ top: 0, behavior: 'instant' });
      document.getElementById('main-content')?.focus({ preventScroll: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const options = Object.fromEntries(
    [
      ...steps.map(({ id, icon, title, brief, page }) => ({
        id,
        icon,
        title,
        brief,
        open: () => (page === 'manual' ? setManual(true) : openSources(page)),
      })),
      {
        id: 'file',
        icon: FileUp,
        title: t('steps.file.title'),
        brief: t('steps.file.brief'),
        open: () => (window.location.hash = '#/cash-flow?import=1'),
      },
    ].map(option => [option.id, option]),
  );
  return (
    <>
      <section className="welcome" aria-labelledby="welcome-title">
        <LogoMark size={48} />
        <h1 id="welcome-title">{t('title')}</h1>
        <p className="welcome-lead">{t('lead')}</p>

        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        <ol className="welcome-steps">
          {!member && (
            <li>
              <span className="welcome-step-n">1</span>
              <div className="grow">
                <strong>{t('currency')}</strong>
                <p>{t('currencyNote')}</p>
              </div>
              <div className="welcome-currency">
                <CurrencySelect />
              </div>
            </li>
          )}
          <li>
            <span className="welcome-step-n">{member ? 1 : 2}</span>
            <div className="grow">
              <strong>{t('firstAccount')}</strong>
              <p>{t('firstAccountNote')}</p>
              <div className="welcome-goals">
                {GOALS.map(goal => (
                  <section key={goal.id} aria-labelledby={`goal-${goal.id}`}>
                    <h2 id={`goal-${goal.id}`}>{t(`goals.${goal.id}`)}</h2>
                    <div className="welcome-grid">
                      {goal.ways.map(way => {
                        const { icon: Icon, title, brief, open } = options[way]!;
                        return (
                          <button key={way} className="welcome-option" onClick={open}>
                            <span className="welcome-option-icon">
                              <Icon size={20} />
                            </span>
                            <strong>{title}</strong>
                            <small>{brief}</small>
                            <ProvidesChips list={provides(way)} />
                            <ChevronRight size={16} className="welcome-arrow" />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          </li>
        </ol>

        <div className="welcome-foot">
          <span>
            <ShieldCheck size={15} /> {t('foot')}
          </span>
          {!member && (
            <>
              <button className="text-button" disabled={busy} onClick={() => void exploreSample()}>
                {t('explore')}
              </button>
              {/* Moving from another server: a backup brings everything back, so it's offered here too. */}
              <button className="text-button" onClick={() => navigate('settings', 'data', { restore: '1' })}>
                {t('restore')}
              </button>
            </>
          )}
        </div>
      </section>
      {manual && <AccountDialog account={null} onClose={() => setManual(false)} />}
    </>
  );
}

/** A compact checklist on the overview until the basics are set up (or dismissed). */
export function GettingStarted() {
  const { t } = useTranslation('welcome');
  const steps = useSteps();
  const [manual, setManual] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED) === '1';
    } catch {
      return false;
    }
  });
  const remaining = steps.filter(s => !s.done);
  if (dismissed || !remaining.length) return null;
  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED, '1');
    } catch {
      // Not persisted in private mode; hidden for this session.
    }
  }
  return (
    <section className="card getting-started" aria-label={t('checklist')}>
      <div className="card-head">
        <div>
          <h2>{t('complete')}</h2>
          <p>{t('progress', { done: steps.length - remaining.length, total: steps.length })}</p>
        </div>
        <button className="icon-btn" aria-label={t('hide')} onClick={dismiss}>
          <X size={16} />
        </button>
      </div>
      <div className="steps-row">
        {steps.map(({ id, icon: Icon, title, text, done, page }) => (
          <button
            key={id}
            className={`step${done ? ' done' : ''}`}
            disabled={done}
            onClick={() => (page === 'manual' ? setManual(true) : openSources(page))}
          >
            <span className="step-icon">{done ? <Check size={15} /> : <Icon size={15} />}</span>
            <span>
              <strong>{title}</strong>
              <small>{done ? t('done') : text}</small>
            </span>
          </button>
        ))}
      </div>
      {manual && <AccountDialog account={null} onClose={() => setManual(false)} />}
    </section>
  );
}
