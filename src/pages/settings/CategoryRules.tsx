// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Settings → Categories: the rules that sort transactions into categories.
import '../../i18n/text/settings';

import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useIsMember } from '../../app/auth';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { ConfirmStep } from '../../components/ui/ConfirmStep';
import { Button } from '../../components/ui/primitives/button';
import { SectionHeading } from '../../components/ui/SectionHeading';
import { SelectField } from '../../components/ui/SelectField';
import { addCategoryRule, api } from '../../lib/api';
import { colorFor } from '../../lib/model';
import { amountText, editableText } from '../../lib/numbers.mjs';

type Rule = {
  text: string;
  category: string;
  kind?: 'Expense' | 'Income';
  accountId?: string;
  min?: string;
  max?: string;
  rename?: string;
  tag?: string;
};

/** What a rule would cover, and the money it would move between categories over the last year, at your share. */
type RulePreview = {
  count: number;
  changes: number;
  moves: { from: string; to: string; count: number; amount: string }[];
  more: number;
  unconverted: number;
  currency: string;
};

/** A rule's conditions, edited and checked against the history before they're saved. */
function RuleConditions({
  rule,
  waits,
  onSave,
  onCancel,
}: {
  rule: Rule;
  /** A change to another rule is being saved: this one's waits for its answer. */
  waits: boolean;
  onSave: (rule: Rule) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('settings');
  const { workspace } = useData();
  // The limits as the person writes them; `sent` reads them back.
  const [draft, setDraft] = useState<Rule>({
    ...rule,
    min: rule.min && editableText(rule.min),
    max: rule.max && editableText(rule.max),
  });
  const { format, currency } = usePreferences();
  // What was checked, with what it would do: only that is saved, never an edit made since.
  const [checked, setChecked] = useState<{ rule: Rule; preview: RulePreview } | null>(null);
  const preview = checked?.preview;
  const edits = useRef(0);
  const [error, setError] = useState('');
  const accounts = (workspace?.accounts ?? []).filter(a => a.kind === 'Cash' || a.kind === 'Debt');
  const change = (patch: Partial<Rule>) => {
    setDraft(d => ({ ...d, ...patch }));
    edits.current++;
    setChecked(null);
  };
  // Amounts as typed, in the region's format: "1,234" is 1234 where a comma groups thousands, never 1.234.
  const sent = (): Rule => ({
    ...draft,
    min: draft.min === undefined ? undefined : amountText(draft.min),
    max: draft.max === undefined ? undefined : amountText(draft.max),
  });
  async function check() {
    setError('');
    const rule = sent();
    const asked = ++edits.current;
    try {
      const preview = await api<RulePreview>('categories/rules/preview', { rule, currency });
      if (asked === edits.current) setChecked({ rule, preview });
    } catch (e) {
      if (asked === edits.current) setError((e as Error).message);
    }
  }
  return (
    <div className="rule-conditions" role="group" aria-label={t('rules.conditionsFor', { text: rule.text })}>
      <div className="rule-field">
        <span aria-hidden="true">{t('rules.direction')}</span>
        <SelectField
          label={t('rules.direction')}
          value={draft.kind ?? 'both'}
          onChange={kind => change({ kind: kind === 'both' ? undefined : (kind as Rule['kind']) })}
          options={[
            { value: 'both', label: t('rules.both') },
            { value: 'Expense', label: t('rules.out') },
            { value: 'Income', label: t('rules.in') },
          ]}
        />
      </div>
      <div className="rule-field">
        <span aria-hidden="true">{t('rules.account')}</span>
        <SelectField
          label={t('rules.account')}
          value={draft.accountId ?? 'any'}
          onChange={id => change({ accountId: id === 'any' ? undefined : id })}
          options={[
            { value: 'any', label: t('rules.anyAccount') },
            ...accounts.map(a => ({ value: a.id, label: a.name })),
          ]}
        />
      </div>
      <label>
        <span>{t('rules.from')}</span>
        <input
          inputMode="decimal"
          value={draft.min ?? ''}
          onChange={e => change({ min: e.target.value || undefined })}
        />
      </label>
      <label>
        <span>{t('rules.to')}</span>
        <input
          inputMode="decimal"
          value={draft.max ?? ''}
          onChange={e => change({ max: e.target.value || undefined })}
        />
      </label>
      <label className="rule-rename">
        <span>{t('rules.rename')}</span>
        <input
          value={draft.rename ?? ''}
          maxLength={60}
          onChange={e => change({ rename: e.target.value || undefined })}
        />
        <small className="muted">{t('rules.renameHint')}</small>
      </label>
      <label className="rule-rename">
        <span>{t('rules.tag')}</span>
        <input value={draft.tag ?? ''} maxLength={40} onChange={e => change({ tag: e.target.value || undefined })} />
        <small className="muted">{t('rules.tagHint')}</small>
      </label>
      <div className="rule-conditions-actions">
        <Button variant="secondary" type="button" onClick={() => void check()}>
          {t('rules.check')}
        </Button>
        <Button
          variant="primary"
          type="button"
          disabled={!checked || waits}
          onClick={() => checked && onSave(checked.rule)}
        >
          {t('rules.save')}
        </Button>
        <Button variant="ghost" type="button" onClick={onCancel}>
          {t('rules.cancel')}
        </Button>
      </div>
      {preview && (
        <div className="form-hint rule-moves" role="status">
          <p>{t('rules.preview', preview)}</p>
          {preview.moves.length > 0 && (
            <>
              <p>{t('rules.movesHead')}</p>
              <ul>
                {preview.moves.map(m => (
                  <li key={`${m.from}-${m.to}`}>
                    <span>{t('rules.move', { from: m.from, to: m.to, count: m.count })}</span>
                    <strong className="num">{format(Number(m.amount), preview.currency)}</strong>
                  </li>
                ))}
              </ul>
              {preview.more > 0 && <p>{t('rules.movesMore', { count: preview.more })}</p>}
            </>
          )}
          {preview.unconverted > 0 && <p>{t('rules.movesUnconverted', { count: preview.unconverted })}</p>}
        </div>
      )}
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Rules created from the category editor ("also for every transaction containing …"). */
export function CategoryRules() {
  const { t } = useTranslation('settings');
  const { t: common } = useTranslation();
  const { reload, workspace } = useData();
  const [editing, setEditing] = useState<number | null>(null);
  // The household's rules sort everyone's transactions; only its admin changes them.
  const member = useIsMember();
  const summary = (rule: Rule) =>
    [
      rule.kind === 'Expense' ? t('rules.summaryOut') : rule.kind === 'Income' ? t('rules.summaryIn') : null,
      rule.accountId ? (workspace?.accounts.find(a => a.id === rule.accountId)?.name ?? null) : null,
      rule.min && rule.max
        ? t('rules.summaryBetween', { min: editableText(rule.min), max: editableText(rule.max) })
        : rule.min
          ? t('rules.summaryFrom', { amount: editableText(rule.min) })
          : rule.max
            ? t('rules.summaryTo', { amount: editableText(rule.max) })
            : null,
      rule.rename ? t('rules.summaryRename', { name: rule.rename }) : null,
      rule.tag ? t('rules.summaryTag', { tag: rule.tag }) : null,
    ]
      .filter(Boolean)
      .join(', ');
  const [data, setData] = useState<{ categories: string[]; rules: Rule[] } | null>(null);
  const [error, setError] = useState('');
  const [match, setMatch] = useState('');
  const [category, setCategory] = useState('');
  const [added, setAdded] = useState<number | null>(null);
  const [lost, setLost] = useState(false);
  const load = () =>
    api<{ categories: string[]; rules: Rule[]; unreadable?: boolean }>('categories')
      // Rules that are there but can't be read are said so, never shown as none.
      .then(found => {
        setLost(Boolean(found.unreadable));
        setData(found.unreadable ? null : found);
      })
      .catch(e => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  // The whole list is saved each time, so another rule's change made before the last one's answer would undo it: the
  // other rules wait. The rule being saved stays open to change, and keeps the focus.
  const [saving, setSaving] = useState<number | 'new' | null>(null);
  const waits = (row: number | 'new') => saving !== null && saving !== row;
  const latest = useRef(0);
  function begin(row: number | 'new') {
    const ticket = ++latest.current;
    setSaving(row);
    return () => ticket === latest.current && setSaving(null);
  }
  async function add() {
    const done = begin('new');
    try {
      const { updated } = await addCategoryRule(match.trim(), category);
      setMatch('');
      setAdded(updated);
      setError('');
      await load();
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      done();
    }
  }
  /** Saves the list with the rule in this row changed or gone; whether it was saved. */
  async function save(row: number, rules: Rule[]) {
    const done = begin(row);
    try {
      const result = await api<{ rules: Rule[] }>('categories/rules', { rules });
      setData(d => (d ? { ...d, rules: result.rules } : d));
      setError('');
      done();
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      done();
      return false;
    }
  }
  return (
    <section className="card settings-card">
      <SectionHeading>{t('rules.title')}</SectionHeading>
      <p className="settings-intro">{t(member ? 'rules.memberIntro' : 'rules.intro')}</p>
      {lost && (
        <p className="alert error" role="alert">
          {common('errors.unreadable')}
        </p>
      )}
      {data && !member && (
        <form
          className="rule-add"
          aria-label={t('rules.add')}
          onSubmit={e => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="rule-field">
            <span>{t('rules.match')}</span>
            <input
              value={match}
              maxLength={80}
              placeholder={t('rules.matchPlaceholder')}
              onChange={e => {
                setMatch(e.target.value);
                setAdded(null);
              }}
            />
          </label>
          <div className="rule-field">
            <span aria-hidden="true">{t('rules.category')}</span>
            <SelectField
              label={t('rules.category')}
              value={category}
              placeholder={t('rules.choose')}
              onChange={setCategory}
              options={data.categories.map(c => ({ value: c, label: c }))}
            />
          </div>
          <Button variant="secondary" type="submit" disabled={waits('new') || !match.trim() || !category}>
            {t('rules.add')}
          </Button>
        </form>
      )}
      {added !== null && (
        <p className="form-hint" role="status">
          {t('rules.added', { count: added })}
        </p>
      )}
      {error && <div className="alert error">{error}</div>}
      {data && !data.rules.length && <p className="muted">{t('rules.none')}</p>}
      {data?.rules.map((rule, i) => (
        <div className="setting-row" key={`${rule.text}-${i}`}>
          <div>
            <strong>“{rule.text}”</strong>
            <p>
              <i className="category-dot" style={{ background: colorFor(rule.category) }} /> {rule.category}
              {summary(rule) && <span className="muted">, {summary(rule)}</span>}
            </p>
            {editing === i && (
              <RuleConditions
                rule={rule}
                waits={waits(i)}
                onCancel={() => setEditing(null)}
                onSave={async next => {
                  if (
                    await save(
                      i,
                      data.rules.map((r, j) => (j === i ? next : r)),
                    )
                  ) {
                    setEditing(null);
                  }
                }}
              />
            )}
          </div>
          {!member && (
            <div className="setting-control rule-actions">
              <button
                className="text-button"
                aria-expanded={editing === i}
                aria-label={t('rules.conditionsFor', { text: rule.text })}
                onClick={() => setEditing(editing === i ? null : i)}
              >
                {t('rules.conditions')}
              </button>
              <SelectField
                label={t('rules.categoryFor', { text: rule.text })}
                value={rule.category}
                disabled={waits(i)}
                onChange={category =>
                  void save(
                    i,
                    data.rules.map((r, j) => (j === i ? { ...r, category } : r)),
                  )
                }
                options={data.categories.map(c => ({ value: c, label: c }))}
              />
              <ConfirmStep
                note={t('rules.deleteNote')}
                action={t('rules.delete', { text: rule.text })}
                busy={waits(i)}
                onConfirm={async () => {
                  if (
                    !(await save(
                      i,
                      data.rules.filter((_, j) => j !== i),
                    ))
                  ) {
                    return;
                  }
                  // An open editor stays with its own rule.
                  setEditing(open => (open === null || open === i ? null : open > i ? open - 1 : open));
                }}
                trigger={ask => (
                  <button
                    className="icon-btn"
                    aria-label={t('rules.delete', { text: rule.text })}
                    disabled={waits(i)}
                    onClick={ask}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              />
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
