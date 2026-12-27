// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Dated facts can correct security identity and describe funds; edits are reversible and never change balances.
import '../../i18n/text/facts';

import { RefreshCw, Undo2 } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { readDraft, usePreferences, writeDraft } from '../../app/preferences';
import { api, type InstrumentEdit, type InstrumentFacts, type InstrumentStore } from '../../lib/api';
import { countryOptions } from '../../lib/countries';
import type { Holding } from '../../lib/investments';
import { decimalText } from '../../lib/numbers.mjs';
import { LoadState } from '../ui/LoadState';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog, InfoTip, Segmented } from '../ui/ui';
import { FundFields } from './facts/FundFields';
import { IdentityFields } from './facts/IdentityFields';
import { PaymentFields } from './facts/PaymentFields';
import { useFundList } from './facts/useFundList';

/** Accepts the decimal comma people type, and stores what the server expects. */
const normalized = (f: InstrumentFacts): InstrumentFacts => ({
  ...f,
  annualCharge: f.annualCharge === null ? null : decimalText(f.annualCharge) || null,
  constituents: f.constituents.map(c => ({ ...c, weight: decimalText(c.weight) })),
  payments: f.payments.map(p => ({ ...p, perShare: decimalText(p.perShare) })),
});

// An unsaved draft survives closing the editor (in this tab only), with the saved facts it started from, so reopening
// can tell whether they changed meanwhile.
type Draft = { facts: InstrumentFacts; basedOn: string };
const draftKey = (key: string) => `facts:${key}`;

export function InstrumentEditor({ holding, onClose }: { holding: Holding; onClose: () => void }) {
  const { t } = useTranslation('facts');
  const { reload } = useData();
  const { currency: reporting } = usePreferences();
  const currency = holding.listings?.[0]?.currency ?? reporting;
  const [store, setStore] = useState<InstrumentStore | null>(null);
  const [initial] = useState<InstrumentFacts>(() => ({
    sector: '',
    country: '',
    asOf: localDate(),
    reference: '',
    annualCharge: null,
    constituents: [],
    payments: [],
  }));
  // The facts with the entry they belong to, so one position's are never kept or saved as another's.
  const [edited, setEdited] = useState<{ key: string | null; facts: InstrumentFacts }>({ key: null, facts: initial });
  const { facts } = edited;
  const [tab, setTab] = useState('identity');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<InstrumentEdit | null>(null);
  const [conflict, setConflict] = useState(false);
  const [restored, setRestored] = useState(false);
  const countries = useMemo(countryOptions, []);
  const shared = holding.metadataKeys?.length ? holding.metadataKeys : [holding.key];
  const scopes = holding.scopes ?? [];
  // Opens on the position that owns its facts, never the entry a wider group still uses.
  const [target, setTarget] = useState(scopes.find(s => s.overridden)?.key ?? 'all');
  const keys = target === 'all' ? shared : [target];
  // The source values of what's being edited: one position's own when "Apply to" picks one.
  const provided = scopes.find(s => s.key === target)?.provided ??
    holding.provided ?? { name: holding.name, isin: holding.isin, assetClass: holding.assetClass };
  const firstKey = keys[0];
  useEffect(() => {
    let live = true;
    setError('');
    api<InstrumentStore>('instruments')
      .then(data => {
        if (live) setStore(data);
      })
      .catch(e => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [attempt]);
  // Another entry (first read, another "Apply to", or a save that split it off) opens with its own facts or draft.
  useEffect(() => {
    if (!store || edited.key === firstKey) return;
    const saved = store.entries[firstKey] || initial;
    const draft = readDraft<Draft>(draftKey(firstKey));
    setEdited({ key: firstKey, facts: draft ? draft.facts : saved });
    setRestored(Boolean(draft));
    // Saved elsewhere after this draft began: the person resolves the conflict.
    setConflict(Boolean(draft && draft.basedOn !== JSON.stringify(saved)));
  }, [store, edited.key, firstKey, initial]);
  // Keep the draft while it differs from what's saved; a save, a reset or an undo that matches clears it.
  const savedFacts = store ? store.entries[firstKey] || initial : null;
  const savedText = savedFacts ? JSON.stringify(savedFacts) : null;
  const dirty = savedText !== null && JSON.stringify(facts) !== savedText;
  useEffect(() => {
    if (savedText === null || conflict || edited.key !== firstKey) return;
    writeDraft(draftKey(firstKey), dirty ? { facts, basedOn: savedText } : null);
  }, [facts, savedText, dirty, conflict, edited.key, firstKey]);
  const showSaved = (data: InstrumentStore) => setEdited({ key: firstKey, facts: data.entries[firstKey] || initial });
  function chooseTarget(next: string) {
    setTarget(next);
    // What was undone, compared or being added belongs to the entry just left.
    setUndo(null);
    setConflict(false);
    list.setImported(null);
    list.setBulk(null);
    setError('');
  }
  const discard = () => {
    writeDraft(draftKey(firstKey), null);
    setRestored(false);
    if (store) showSaved(store);
  };
  const patch = (change: Partial<InstrumentFacts>) => setEdited(e => ({ ...e, facts: { ...e.facts, ...change } }));
  const list = useFundList(facts, patch);
  async function save(event: FormEvent) {
    event.preventDefault();
    await apply(normalized(facts));
  }
  /** Someone else saved first. Either way, nothing is lost until the person chooses. */
  async function resolve(keep: boolean) {
    setBusy(true);
    setError('');
    try {
      const data = await api<InstrumentStore>('instruments');
      setStore(data);
      setConflict(false);
      setUndo(null); // it was for facts that have since changed
      if (!keep) showSaved(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function apply(next: InstrumentFacts | null) {
    if (!store) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<InstrumentEdit>('instruments/save', {
        keys,
        facts: next,
        expectedRevision: store.revision,
      });
      setUndo(result);
      list.setBulk(null);
      // Show the server's copy and drop the draft.
      const data = await api<InstrumentStore>('instruments').catch(() => null);
      if (data) {
        setStore(data);
        showSaved(data);
      } else {
        setStore({ ...store, revision: result.revision });
        writeDraft(draftKey(firstKey), null);
        if (next === null) setEdited({ key: firstKey, facts: initial });
      }
      setRestored(false);
      await reload();
    } catch (e) {
      if ((e as { status?: number }).status === 409) setConflict(true);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    if (!undo || !store) return;
    setBusy(true);
    setError('');
    try {
      const data = await api<InstrumentStore>('instruments/undo', { ...undo, expectedRevision: store.revision });
      setStore(data);
      setUndo(null);
      showSaved(data);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={t('title', { name: holding.symbol || holding.name })} wide onClose={onClose}>
      <p>
        {t('intro')} <InfoTip label={t('introLabel')}>{t('introMore')}</InfoTip>
      </p>
      {!store ? (
        <LoadState label={t('loading')} error={error} retry={() => setAttempt(n => n + 1)} />
      ) : (
        <form className="form facts-form" onSubmit={save}>
          {restored && dirty && !conflict && (
            <div className="alert note" role="status">
              {t('draftBack')}
              <button type="button" className="text-button" onClick={discard}>
                {t('discardDraft')}
              </button>
            </div>
          )}
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          {conflict && (
            <div className="notice info" role="alert">
              {t('conflict')}
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void resolve(true)}>
                {t('keepDraft')}
              </Button>
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void resolve(false)}>
                <RefreshCw size={15} /> {t('loadLatest')}
              </Button>
            </div>
          )}
          {undo && (
            <div className="notice info" role="status">
              {t('updated')}
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void restore()}>
                <Undo2 size={15} /> {t('undo')}
              </Button>
            </div>
          )}
          <Segmented
            label={t('section')}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'identity', label: t('tabs.identity') },
              { value: 'fund', label: t('tabs.fund') },
              { value: 'payments', label: t('tabs.payments') },
            ]}
            mobileSelect
          />
          {scopes.length > 1 && (
            <label>
              {t('applyTo')}
              <SelectField
                label={t('applyToLabel')}
                value={target}
                disabled={busy}
                onChange={chooseTarget}
                options={[
                  { value: 'all', label: t('allSources') },
                  ...scopes.map(s => ({
                    value: s.key,
                    label: t('onlySource', { name: s.label }),
                    hint: s.overridden ? t('ownFacts') : undefined,
                  })),
                ]}
              />
              <span className="form-hint">{t('applyHint')}</span>
            </label>
          )}
          <fieldset disabled={busy} className="facts-fields">
            {tab === 'identity' && (
              <IdentityFields
                facts={facts}
                provided={provided}
                isin={holding.isin}
                countries={countries}
                patch={patch}
              />
            )}
            {tab === 'fund' && (
              <FundFields facts={facts} list={list} countries={countries} patch={patch} onError={setError} />
            )}
            {tab === 'payments' && <PaymentFields payments={facts.payments} currency={currency} patch={patch} />}
            <div className="form-row facts-reference">
              <label>
                {t('date')}
                <input type="date" required value={facts.asOf} onChange={e => patch({ asOf: e.target.value })} />
              </label>
              <label>
                {t('reference')}
                <input
                  required
                  value={facts.reference}
                  onChange={e => patch({ reference: e.target.value })}
                  placeholder={t('referencePlaceholder')}
                  maxLength={300}
                />
              </label>
            </div>
          </fieldset>
          <div className="form-actions">
            <Button variant="ghost" type="button" disabled={busy} onClick={() => void apply(null)}>
              {t('removeAll')}
            </Button>
            <Button variant="secondary" type="button" onClick={onClose}>
              {t('close')}
            </Button>
            <Button variant="primary" disabled={busy}>
              {busy ? t('saving') : t('save')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
