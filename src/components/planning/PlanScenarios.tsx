// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Named planning scenarios: Planning's numbers saved under a name, kept on the server per person.
import '../../i18n/text/planning';

import { Bookmark } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { keptHere, usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import {
  getPlanningScenarios,
  type PlanningScenario,
  type ReadFailure,
  readFailure,
  removePlanningScenario,
  savePlanningScenario,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { Button } from '../ui/primitives/button';
import { Dialog, ReadFailed } from '../ui/ui';

type Numbers = Record<string, number>;
const same = (a: Numbers, b: Numbers) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(key => a[key] === b[key]);
};

export function PlanScenarios({
  edits,
  currency,
  onLoad,
  blocked = false,
}: {
  /** A field holds something it didn't take: the numbers in use aren't all on screen, so none is saved. */
  blocked?: boolean;
  /** The numbers typed into Planning right now (what a scenario saves and replaces). */
  edits: Record<string, number>;
  currency: string;
  onLoad: (values: Record<string, number>) => void;
}) {
  const { t } = useTranslation('planning');
  // Until the saved numbers have arrived, what's typed here is only part of them: not a whole set to save.
  const { planningReady } = usePreferences();
  const { navigate } = useRoute();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<PlanningScenario[] | null>(null);
  const [failed, setFailed] = useState<ReadFailure>(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Removing is asked once more in the row itself: a removed scenario can't be brought back.
  const [asking, setAsking] = useState<string | null>(null);
  const load = () => {
    setFailed(false);
    getPlanningScenarios()
      .then(data => setList(data.scenarios))
      .catch(error => setFailed(readFailure(error)));
  };
  useEffect(load, []);
  // The scenario whose numbers are the ones in use, if any.
  const inUse = list?.find(s => same(s.values, edits)) ?? null;
  async function save(event: FormEvent) {
    event.preventDefault();
    // Never from a tab still open for someone signed in here before.
    if (!keptHere()) return;
    setBusy(true);
    setError('');
    try {
      const data = await savePlanningScenario({ name, values: edits, currency });
      setList(data.scenarios);
      setName('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setError('');
    setAsking(null);
    try {
      setList((await removePlanningScenario(id)).scenarios);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <button className="text-button" onClick={() => setOpen(true)}>
        <Bookmark size={13} /> {inUse ? t('scenarios.using', { name: inUse.name }) : t('scenarios.button')}
      </button>
      {open && (
        <Dialog
          title={t('scenarios.title')}
          onClose={() => {
            setOpen(false);
            setAsking(null);
          }}
        >
          <p className="muted">{t('scenarios.intro')}</p>
          <form className="scenario-save" onSubmit={event => void save(event)}>
            <label>
              <span>{t('scenarios.name')}</span>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t('scenarios.placeholder')}
                maxLength={80}
                required
              />
            </label>
            <Button variant="primary" type="submit" disabled={busy || blocked || !planningReady || !name.trim()}>
              {t('scenarios.save')}
            </Button>
          </form>
          {blocked && <p className="muted">{t('fixFirst')}</p>}
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          {failed && <ReadFailed what={t('scenarios.readWhat')} failed={failed} onRetry={load} />}
          {list && !list.length && <p className="muted">{t('scenarios.none')}</p>}
          {list && list.length > 0 && (
            <ul className="scenario-list" aria-label={t('scenarios.title')}>
              {list.map(s => (
                <li key={s.id}>
                  <span className="grow">
                    <strong>{s.name}</strong>
                    <small className="muted">
                      {/* Amounts are kept as typed: in another currency they'd be read as this one's. */}
                      {s.currency !== currency
                        ? t('scenarios.savedIn', { date: shortDate(s.savedAt), currency: s.currency })
                        : t('scenarios.saved', { date: shortDate(s.savedAt) })}
                    </small>
                  </span>
                  {asking === s.id ? (
                    <span className="row-confirm" role="group" aria-label={t('scenarios.removeAsk')}>
                      <span>{t('scenarios.removeAsk')}</span>
                      <Button variant="danger" onClick={() => void remove(s.id)}>
                        {t('scenarios.removeShort')}
                      </Button>
                      <Button variant="secondary" autoFocus onClick={() => setAsking(null)}>
                        {t('scenarios.keep')}
                      </Button>
                    </span>
                  ) : (
                    <>
                      {inUse?.id === s.id ? (
                        <span className="chip on">{t('scenarios.inUse')}</span>
                      ) : (
                        <Button
                          variant="secondary"
                          onClick={() => {
                            onLoad(s.values);
                            setOpen(false);
                          }}
                        >
                          {t('scenarios.load')}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        aria-label={t('scenarios.remove', { name: s.name })}
                        onClick={() => setAsking(s.id)}
                      >
                        {t('scenarios.removeShort')}
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {list && list.length > 1 && (
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                navigate('planning', 'compare');
              }}
            >
              {t('compareSaved.two')}
            </Button>
          )}
        </Dialog>
      )}
    </>
  );
}
