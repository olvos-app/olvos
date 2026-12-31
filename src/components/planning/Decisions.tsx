// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Decisions: a question weighed against today's figures, frozen, with two to four options of exact assumptions side by
// side, what is still unknown, the option chosen and why, and a day to look at it again. Nothing here changes records.
import '../../i18n/text/planning';

import { Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DAY, localDate } from '../../../shared/core/period.mjs';
import { optionEffects } from '../../../shared/planning/decisions.mjs';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import {
  createDecision,
  type Decision,
  type DecisionOption,
  getDecisions,
  rebaseDecision,
  removeDecision,
  reviewedDecision,
  saveDecision,
} from '../../lib/api';
import { shortDate } from '../../lib/model';
import { amountText, editableText, toneOf } from '../../lib/numbers.mjs';
import { LinesChart } from '../charts/LinesChart';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { SignButton } from '../ui/SignButton';
import { Card, InfoTip, ReadFailed } from '../ui/ui';

const COLORS = ['var(--chart-compare)', 'var(--data)', 'var(--chart-2)', 'var(--chart-5)'];
const MAX_OPTIONS = 4;

/** Typed text as a stored amount ('' when empty or only a minus so far), or null when it isn't one. */
function stored(text: string): string | null {
  if (!text.trim() || text.trim() === '-') return '';
  const value = amountText(text);
  return /^-?\d{1,12}(\.\d{1,2})?$/.test(value) ? value : null;
}
const editable = (value: string) => (value ? editableText(Number(value)) : '');

export function Decisions() {
  const { t } = useTranslation('planning');
  const { currency } = usePreferences();
  const [list, setList] = useState<Decision[] | null>(null);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  // Typed and not saved, by decision: closing one or opening another loses nothing.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const keepDraft = useCallback(
    (id: string, draft: Draft | null) => setDrafts(({ [id]: _, ...rest }) => (draft ? { ...rest, [id]: draft } : rest)),
    [],
  );
  const read = useRead(
    () => getDecisions(),
    [],
    () => null,
  );
  const decisions = list ?? read.data?.decisions ?? null;

  async function ask(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const answer = await createDecision({
        question: question.trim(),
        currency,
        today: localDate(),
        options: [
          { name: t('decisions.asThingsAre'), income: '', spending: '', oneOffs: [] },
          { name: t('decisions.theChange'), income: '', spending: '', oneOffs: [] },
        ],
      });
      setList(answer.decisions);
      setOpen(answer.saved ?? null);
      setQuestion('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t('decisions.title')} notes={[t('decisions.subtitle')]}>
      {read.failed && !decisions && (
        <ReadFailed what={t('decisions.readWhat')} failed={read.failed} onRetry={read.retry} />
      )}
      <form className="decision-ask" onSubmit={event => void ask(event)}>
        <label>
          {t('decisions.question')}
          <input
            value={question}
            maxLength={140}
            required
            pattern=".*\S.*"
            title={t('decisions.questionNeeded')}
            onChange={e => setQuestion(e.target.value)}
            placeholder={t('decisions.questionPlaceholder')}
          />
        </label>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('decisions.weigh')}
        </Button>
      </form>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {decisions && decisions.length === 0 && <p className="muted">{t('decisions.none')}</p>}
      {decisions && decisions.length > 0 && (
        <ul className="decision-list">
          {decisions.map(d => (
            <li key={d.id}>
              {open === d.id ? (
                <DecisionEditor
                  decision={d}
                  kept={drafts[d.id]}
                  onDraft={keepDraft}
                  onClose={() => setOpen(null)}
                  onChanged={next => {
                    setList(next);
                    if (!next.some(x => x.id === d.id)) setOpen(null);
                  }}
                />
              ) : (
                <button type="button" className="decision-row" onClick={() => setOpen(d.id)}>
                  <span className="grow">{d.question}</span>
                  <small className="muted">
                    {d.chosen
                      ? t('decisions.chose', { name: d.options.find(o => o.id === d.chosen!.option)?.name ?? '' })
                      : t('decisions.open')}
                    {d.reviewOn ? `, ${t('decisions.lookOn', { date: shortDate(d.reviewOn) })}` : ''}
                    {drafts[d.id] ? `, ${t('decisions.unsaved')}` : ''}
                  </small>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

type Draft = {
  question: string;
  options: (Omit<DecisionOption, 'oneOffs'> & { oneOffs: { date: string; amount: string; note: string }[] })[];
  unknowns: string;
  chosen: string;
  why: string;
  reviewOn: string;
};

const draftOf = (d: Decision): Draft => ({
  question: d.question,
  options: d.options.map(o => ({
    ...o,
    income: editable(o.income),
    spending: editable(o.spending),
    oneOffs: o.oneOffs.map(x => ({ ...x, amount: editable(x.amount) })),
  })),
  unknowns: d.unknowns.join('\n'),
  chosen: d.chosen?.option ?? '',
  why: d.chosen?.why ?? '',
  reviewOn: d.reviewOn ?? '',
});

function DecisionEditor({
  decision,
  kept,
  onDraft,
  onClose,
  onChanged,
}: {
  decision: Decision;
  /** What was typed here before and not saved. */
  kept?: Draft;
  onDraft: (id: string, draft: Draft | null) => void;
  onClose: () => void;
  onChanged: (list: Decision[]) => void;
}) {
  const { t } = useTranslation('planning');
  const { format: shown } = usePreferences();
  const [draft, setDraft] = useState<Draft>(() => kept ?? draftOf(decision));
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(decision));
  useEffect(() => onDraft(decision.id, dirty ? draft : null), [decision.id, draft, dirty, onDraft]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const b = decision.baseline;
  // Amounts are in the currency the figures were frozen in, whatever the display currency is now.
  const format = (n: number, _?: undefined, options?: { sign?: boolean }) => shown(n, b.currency, options);
  const today = localDate();
  const due = Boolean(
    decision.reviewOn && decision.reviewOn <= today && !((decision.reviewedOn ?? '') >= decision.reviewOn),
  );
  // Each option as stored, or the first field that can't be read.
  const parsed = draft.options.map(o => ({
    ...o,
    income: stored(o.income),
    spending: stored(o.spending),
    oneOffs: o.oneOffs.map(x => ({ ...x, amount: stored(x.amount) })),
  }));
  const unreadable = parsed.some(o => o.income === null || o.spending === null || o.oneOffs.some(x => !x.amount));
  const effects = parsed.map(o =>
    o.income === null || o.spending === null
      ? null
      : optionEffects(b, {
          income: o.income,
          spending: o.spending,
          oneOffs: o.oneOffs.filter(x => x.amount && x.date) as { date: string; amount: string }[],
        }),
  );
  // Every option draws the same path: nothing to compare yet, so the chart waits for a change.
  const alike =
    effects.length > 1 &&
    effects.every(
      e =>
        e &&
        effects[0] &&
        e.path.length === effects[0].path.length &&
        e.path.every((v: number, k: number) => v === effects[0]!.path[k]),
    );
  const change = (index: number, patch: Partial<Draft['options'][number]>) =>
    setDraft(d => ({ ...d, options: d.options.map((o, i) => (i === index ? { ...o, ...patch } : o)) }));
  const changeOneOff = (index: number, at: number, patch: Partial<Draft['options'][number]['oneOffs'][number]>) =>
    change(index, { oneOffs: draft.options[index].oneOffs.map((x, n) => (n === at ? { ...x, ...patch } : x)) });

  // Only a save replaces what is being typed; looking again or new figures leave the draft as it is.
  async function run(action: () => Promise<{ decisions: Decision[] }>, { reset = false } = {}) {
    setError('');
    setBusy(true);
    try {
      const answer = await action();
      onChanged(answer.decisions);
      const next = answer.decisions.find(d => d.id === decision.id);
      if (next && reset) setDraft(draftOf(next));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    run(
      () =>
        saveDecision({
          id: decision.id,
          question: draft.question,
          options: parsed.map(o => ({
            id: o.id,
            name: o.name,
            income: o.income ?? '',
            spending: o.spending ?? '',
            oneOffs: o.oneOffs.map(x => ({ date: x.date, amount: x.amount ?? '', note: x.note })),
          })),
          unknowns: draft.unknowns.split('\n'),
          chosen: draft.chosen ? { option: draft.chosen, why: draft.why } : null,
          reviewOn: draft.reviewOn || null,
        }),
      { reset: true },
    );
  const days = b.path.map((_, i) => {
    const date = new Date(Date.parse(b.asOf) + i * DAY).toISOString().slice(0, 10);
    return date;
  });

  return (
    <section className="decision" aria-label={decision.question}>
      <div className="decision-head">
        {/* Wraps rather than cutting a long question on a phone. */}
        <textarea
          className="decision-question"
          aria-label={t('decisions.question')}
          value={draft.question}
          maxLength={140}
          rows={1}
          onChange={e => setDraft(d => ({ ...d, question: e.target.value.replace(/\n/g, ' ') }))}
        />
        <button type="button" className="text-button" onClick={onClose}>
          {t('decisions.close')}
        </button>
      </div>
      <p className="decision-baseline muted">
        {t('decisions.baseline', {
          date: shortDate(b.asOf),
          cash: format(b.cash),
          income: format(b.income),
          spending: format(b.spending),
        })}{' '}
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void run(() => rebaseDecision({ id: decision.id, today }))}
        >
          {t('decisions.rebase')}
        </button>
      </p>
      {due && (
        <div className="alert info decision-due" role="status">
          <span className="grow">{t('decisions.due')}</span>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void run(() => reviewedDecision({ id: decision.id, today }))}
          >
            {t('decisions.lookedAt')}
          </Button>
        </div>
      )}
      {alike ? (
        <p className="decision-alike muted" role="status">
          {t('decisions.alike', { name: draft.options[1]?.name || t('decisions.option', { n: 2 }) })}
        </p>
      ) : (
        <LinesChart
          projected
          floor={null}
          format={format}
          labels={days.map(shortDate)}
          dates={days}
          series={effects.flatMap((e, i) =>
            e
              ? [
                  {
                    key: `o${i}`,
                    label: draft.options[i].name || t('decisions.option', { n: i + 1 }),
                    color: COLORS[i],
                    values: e.path,
                  },
                ]
              : [],
          )}
        />
      )}
      <div className="decision-options">
        {draft.options.map((o, i) => {
          const e = effects[i];
          return (
            <fieldset key={o.id ?? i} className="decision-option">
              <legend className="sr-only">{o.name || t('decisions.option', { n: i + 1 })}</legend>
              <div className="decision-option-head">
                <span className="decision-swatch" style={{ background: COLORS[i] }} aria-hidden="true" />
                <input
                  aria-label={t('decisions.optionName', { n: i + 1 })}
                  value={o.name}
                  maxLength={60}
                  onChange={ev => change(i, { name: ev.target.value })}
                />
                {draft.options.length > 2 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('decisions.removeOption', { name: o.name || t('decisions.option', { n: i + 1 }) })}
                    onClick={() =>
                      setDraft(d => ({
                        ...d,
                        options: d.options.filter((_, k) => k !== i),
                        chosen: d.chosen === o.id ? '' : d.chosen,
                      }))
                    }
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                )}
              </div>
              <div className="form-row">
                {(['income', 'spending'] as const).map(field => (
                  <div className="signed-field" key={field}>
                    <label>
                      {t(`decisions.${field}`)}
                      <input
                        inputMode="decimal"
                        value={o[field]}
                        placeholder="0"
                        aria-invalid={stored(o[field]) === null}
                        onChange={ev => change(i, { [field]: ev.target.value })}
                      />
                    </label>
                    <SignButton value={o[field]} onChange={value => change(i, { [field]: value })} />
                  </div>
                ))}
              </div>
              {o.oneOffs.map((x, k) => (
                <div className="decision-oneoff" key={k}>
                  <label>
                    {t('decisions.oneOffDate')}
                    <input type="date" value={x.date} onChange={ev => changeOneOff(i, k, { date: ev.target.value })} />
                  </label>
                  <div className="signed-field">
                    <label>
                      {t('decisions.oneOffAmount')}
                      <input
                        inputMode="decimal"
                        value={x.amount}
                        placeholder="-1000"
                        aria-invalid={!stored(x.amount)}
                        onChange={ev => changeOneOff(i, k, { amount: ev.target.value })}
                      />
                    </label>
                    <SignButton value={x.amount} onChange={amount => changeOneOff(i, k, { amount })} />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('decisions.removeOneOff')}
                    onClick={() => change(i, { oneOffs: o.oneOffs.filter((_, n) => n !== k) })}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </Button>
                </div>
              ))}
              {o.oneOffs.length < 10 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => change(i, { oneOffs: [...o.oneOffs, { date: today, amount: '', note: '' }] })}
                >
                  <Plus size={14} aria-hidden="true" /> {t('decisions.addOneOff')}
                </button>
              )}
              {e ? (
                <dl className="decision-effects">
                  <div>
                    <dt>{t('decisions.lowest')}</dt>
                    <dd className={`num ${!e.partial && e.lowest.balance < 0 ? 'negative' : ''}`}>
                      {/* Of what is known only, so neither its day nor going below zero is said. */}
                      {format(e.lowest.balance)}{' '}
                      <small>{e.partial ? t('decisions.knownOnly') : shortDate(e.lowest.date)}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('decisions.kept')}</dt>
                    <dd className={`num ${e.kept !== null && e.kept < 0 ? 'negative' : ''}`}>
                      {e.kept === null ? t('decisions.unknown') : format(e.kept)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('decisions.runway')}</dt>
                    <dd className="num">
                      {e.runway === null ? t('decisions.unknown') : t('decisions.months', { count: e.runway })}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('decisions.year')}</dt>
                    <dd className={`num ${toneOf(e.year) ?? ''}`}>
                      {e.year === 0 ? t('decisions.same') : format(e.year, undefined, { sign: true })}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="form-error">{t('decisions.unreadable')}</p>
              )}
              {e && parsed[i].oneOffs.some(x => !x.amount) && (
                <p className="form-error">{t('decisions.oneOffUnreadable')}</p>
              )}
              {e?.firstNegative && (
                <p className="form-hint negative">{t('decisions.belowZero', { date: shortDate(e.firstNegative) })}</p>
              )}
            </fieldset>
          );
        })}
      </div>
      {draft.options.length < MAX_OPTIONS && (
        <button
          type="button"
          className="text-button"
          onClick={() =>
            setDraft(d => ({
              ...d,
              options: [
                ...d.options,
                { name: t('decisions.option', { n: d.options.length + 1 }), income: '', spending: '', oneOffs: [] },
              ],
            }))
          }
        >
          <Plus size={14} aria-hidden="true" /> {t('decisions.addOption')}
        </button>
      )}
      <div className="decision-notes">
        <label>
          <span>
            {t('decisions.unknowns')} <InfoTip label={t('decisions.unknowns')}>{t('decisions.unknownsInfo')}</InfoTip>
          </span>
          <textarea
            rows={3}
            value={draft.unknowns}
            onChange={e => setDraft(d => ({ ...d, unknowns: e.target.value }))}
            placeholder={t('decisions.unknownsPlaceholder')}
          />
        </label>
        <div className="decision-choice">
          <label>
            {t('decisions.choice')}
            <SelectField
              label={t('decisions.choice')}
              value={draft.chosen || 'none'}
              onChange={value => setDraft(d => ({ ...d, chosen: value === 'none' ? '' : value }))}
              options={[
                { value: 'none', label: t('decisions.notYet') },
                // Only saved options can be chosen: a new one has no id until it is saved.
                ...draft.options.flatMap((o, i) =>
                  o.id ? [{ value: o.id, label: o.name || t('decisions.option', { n: i + 1 }) }] : [],
                ),
              ]}
            />
          </label>
          {draft.chosen && (
            <label>
              {t('decisions.why')}
              <input value={draft.why} maxLength={280} onChange={e => setDraft(d => ({ ...d, why: e.target.value }))} />
            </label>
          )}
        </div>
        <label>
          {t('decisions.reviewOn')}
          <input
            type="date"
            value={draft.reviewOn}
            min={today}
            onChange={e => setDraft(d => ({ ...d, reviewOn: e.target.value }))}
          />
        </label>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="decision-actions">
        <Button variant="primary" disabled={busy || unreadable} onClick={() => void save()}>
          {t('decisions.save')}
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(draftOf(decision))}>
            {t('decisions.discard')}
          </Button>
        )}
        {confirming ? (
          <span className="row-confirm" role="group" aria-label={t('decisions.removeAsk')}>
            {/* Keep lands where Remove was, so a quick second tap keeps the decision. */}
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t('decisions.keep')}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => void run(() => removeDecision(decision.id))}>
              {t('decisions.removeYes')}
            </Button>
          </span>
        ) : (
          <Button variant="ghost" onClick={() => setConfirming(true)}>
            {t('decisions.remove')}
          </Button>
        )}
      </div>
      <p className="form-hint">{t('decisions.noRecords')}</p>
    </section>
  );
}
