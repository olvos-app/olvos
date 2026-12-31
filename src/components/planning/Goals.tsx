// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Saved goals: progress from linked accounts or an amount entered by hand, with an on-track status against a
// steady path to the target date. The bar's marker shows where that path is today.
import '../../i18n/text/goals';

import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { addMonthsClamped, DAY, localDate } from '../../../shared/core/period.mjs';
import { futureCost } from '../../../shared/planning/planning.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import { getGoals, type Goal, type GoalInput, moveGoal, peek, removeGoal, restoreGoal, saveGoal } from '../../lib/api';
import { shortDate } from '../../lib/model';
import { amountText, editableText } from '../../lib/numbers.mjs';
import { Button } from '../ui/primitives/button';
import { Card, Dialog, ReadFailed, useBarWidth } from '../ui/ui';

const TONES: Record<Goal['status'], string> = {
  open: '',
  'on-track': 'ready',
  behind: 'configured',
  reached: 'ready',
  missed: 'error',
  unknown: '',
};

export function useGoals() {
  const { revision } = useData();
  // A revisit starts from the read kept in memory, so the card never flashes a placeholder; a failed read says so.
  const read = useRead(
    () => getGoals().then(data => data.goals),
    [],
    () => peek<{ goals: Goal[] }>('goals', {})?.goals ?? null,
    [revision],
  );
  return { goals: read.data, failed: read.failed, load: read.retry };
}

export function GoalRow({ goal, actions, inflation }: { goal: Goal; actions?: ReactNode; inflation?: number }) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('goals');
  const { format } = usePreferences();
  const money = (n: number) => format(n, goal.currency);
  const left = goal.date ? (Date.parse(goal.date) - Date.now()) / (365.25 * DAY) : 0;
  const inflated =
    inflation && left >= 1 && goal.status !== 'reached' ? futureCost(Number(goal.target), inflation, left) : null;
  return (
    <div className="goal-row">
      <div className="goal-head">
        <strong>{goal.name}</strong>
        <span className={`status ${TONES[goal.status]}`}>
          <i />
          {t(`status.${goal.status}`)}
        </span>
        {actions}
      </div>
      <span className="usual-bars" aria-hidden="true">
        <span style={{ width: barWidth(goal.share, 1), background: 'var(--data)' }} />
        {goal.expectedShare !== null && (
          <span className="usual-mark" style={{ insetInlineStart: `${goal.expectedShare * 100}%` }} />
        )}
      </span>
      <span className="goal-amount">
        {/* Nothing of it known is not €0 saved; a part of it is said to be one. */}
        <strong className="num">
          {goal.complete ? money(goal.amount) : goal.amount > 0 ? t('atLeast', { amount: money(goal.amount) }) : '—'}
        </strong>{' '}
        <span>
          {goal.date
            ? t('ofTargetBy', { target: format(Number(goal.target), goal.currency), date: shortDate(goal.date) })
            : t('ofTarget', { target: format(Number(goal.target), goal.currency) })}
        </span>
      </span>
      {goal.monthlyNeeded !== null && (
        <small className="muted">
          {goal.stretch
            ? goal.monthlyKept === null
              ? t('stretchAny', { amount: money(goal.monthlyNeeded) })
              : t(goal.neededAhead ? 'stretchAhead' : 'stretch', {
                  amount: money(goal.monthlyNeeded),
                  kept: money(goal.monthlyKept),
                })
            : t('monthlyNeeded', { amount: money(goal.monthlyNeeded) })}
        </small>
      )}
      {goal.aheadUnknown && <small className="muted">{t('aheadUnknown')}</small>}
      {inflated && <small className="muted">{t('inflated', { amount: format(inflated, goal.currency) })}</small>}
      {!goal.complete && <small className="goal-incomplete">{t('incomplete')}</small>}
      {!!goal.sharedWith?.length && (
        <small className="muted">{t('sharedWith', { names: goal.sharedWith.join(', ') })}</small>
      )}
    </div>
  );
}

export function GoalsCard({
  draft,
  onDraftUsed,
  inflation,
}: {
  draft?: Partial<GoalInput> | null;
  onDraftUsed?: () => void;
  inflation?: number;
}) {
  const { t } = useTranslation('goals');
  const { format } = usePreferences();
  const { goals: read, failed, load } = useGoals();
  const [editing, setEditing] = useState<Partial<GoalInput> | null>(null);
  useEffect(() => {
    if (draft) setEditing(draft);
  }, [draft]);
  // A removed goal can be put back for a few minutes, with its original start and place in the list.
  const [removed, setRemoved] = useState<{ id: string; name: string } | null>(null);
  const [undoError, setUndoError] = useState('');
  const [moveError, setMoveError] = useState('');
  function close(changed: boolean, gone?: { id: string; name: string }) {
    setEditing(null);
    onDraftUsed?.();
    setRemoved(gone ?? null);
    setUndoError('');
    if (changed) load();
  }
  async function undoRemove() {
    if (!removed) return;
    try {
      await restoreGoal(removed.id);
      setRemoved(null);
      load();
    } catch (e) {
      setUndoError((e as Error).message);
    }
  }
  async function move(id: string, way: 'up' | 'down') {
    setMoveError('');
    try {
      await moveGoal(id, way);
      load();
    } catch (e) {
      setMoveError((e as Error).message);
    }
  }
  if (!read && failed) {
    return (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} failed={failed} onRetry={load} />
      </Card>
    );
  }
  // While the goals are read the card stands as it does with none, with nothing to press yet.
  const goals = read ?? [];
  // Each goal may fit on its own; check that they fit together.
  const open = goals.filter(g => g.monthlyNeeded !== null && !g.planned);
  const needed = open.reduce((s, g) => s + (g.monthlyNeeded ?? 0), 0);
  const kept = open[0]?.monthlyKept ?? null;
  // A sum without a goal whose need isn't known would say more than it knows.
  const allKnown = !goals.some(g => g.status === 'unknown' && g.date && !g.planned);
  const fit =
    allKnown && open.length > 1 && kept !== null && open.every(g => g.currency === open[0].currency)
      ? t(needed > kept ? 'fitShort' : 'fit', {
          needed: format(needed, open[0].currency),
          kept: format(kept, open[0].currency),
        })
      : undefined;
  return (
    <>
      <Card
        title={t('title')}
        // A refresh that failed says so even while the last list is still shown.
        subtitle={
          failed ? (
            <ReadFailed what={t('readWhat')} failed={failed} onRetry={load} />
          ) : (
            (fit ?? (goals.length > 1 ? t('priority') : goals.length ? undefined : t('emptyBody')))
          )
        }
        bodyClass={goals.length || removed ? undefined : ''}
        action={
          // With no goals the heading carries a plain button and one line says what a goal is; otherwise a text
          // button in the heading.
          goals.length ? (
            <button className="text-button" onClick={() => setEditing({})}>
              <Plus size={14} /> <span>{t('add')}</span>
            </button>
          ) : (
            <Button variant="secondary" disabled={!read} onClick={() => setEditing({})}>
              {t('add')}
            </Button>
          )
        }
      >
        {removed && (
          <p className="notice info" role="status">
            <span>
              {t('removed', { name: removed.name })}
              {undoError ? ` ${undoError}` : ''}
            </span>
            {!undoError && (
              <button className="text-button" onClick={() => void undoRemove()}>
                <Undo2 size={13} /> {t('undo')}
              </button>
            )}
          </p>
        )}
        {moveError && (
          <p className="form-error" role="alert">
            {moveError}
          </p>
        )}
        {goals.length ? (
          <div className="budget-grid goal-grid">
            {goals.map((goal, index) => (
              <GoalRow
                key={goal.id}
                goal={goal}
                inflation={inflation}
                actions={
                  <>
                    {/* The list is the priority order: higher goals fill shared accounts and monthly saving first. */}
                    {goals.length > 1 && (
                      <>
                        <button
                          className="icon-btn"
                          aria-label={t('moveUp', { name: goal.name })}
                          disabled={index === 0}
                          onClick={() => void move(goal.id, 'up')}
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          className="icon-btn"
                          aria-label={t('moveDown', { name: goal.name })}
                          disabled={index === goals.length - 1}
                          onClick={() => void move(goal.id, 'down')}
                        >
                          <ArrowDown size={14} />
                        </button>
                      </>
                    )}
                    <button
                      className="icon-btn"
                      aria-label={t('edit', { name: goal.name })}
                      onClick={() => setEditing(goal)}
                    >
                      <Pencil size={14} />
                    </button>
                  </>
                }
              />
            ))}
          </div>
        ) : null}
      </Card>
      {editing && <GoalDialog goal={editing} onClose={close} />}
    </>
  );
}

// Goal templates: a name and a sensible horizon to start from, in months.
const TEMPLATES = [
  ['emergency', 6],
  ['holiday', 9],
  ['home', 36],
  ['car', 24],
  ['wedding', 18],
  ['education', 48],
  ['purchase', 12],
] as const;
const monthsAhead = (months: number) => addMonthsClamped(localDate(), months);

function GoalDialog({
  goal,
  onClose,
}: {
  goal: Partial<GoalInput>;
  onClose: (changed: boolean, removed?: { id: string; name: string }) => void;
}) {
  const { currency } = usePreferences();
  const { workspace } = useModel();
  const owned = workspace.accounts.filter(a => a.kind !== 'Debt');
  const [linked, setLinked] = useState<string[]>(goal.accountIds ?? []);
  const [planned, setPlanned] = useState(goal.planned ?? false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const goalCurrency = goal.currency ?? currency;
  const { t } = useTranslation('goals');
  const nameField = useRef<HTMLInputElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  async function run(action: () => Promise<unknown>, removed?: { id: string; name: string }) {
    setBusy(true);
    setError('');
    try {
      await action();
      onClose(true, removed);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() =>
      saveGoal({
        ...(goal.id ? { id: goal.id } : {}),
        name: String(form.get('name')),
        target: amountText(String(form.get('target'))),
        currency: goalCurrency,
        date: String(form.get('date')) || null,
        accountIds: linked,
        planned,
        saved: amountText(String(form.get('saved') ?? '0')) || '0',
      }),
    );
  }
  return (
    <Dialog
      guard
      title={goal.id ? t('dialog.edit', { name: goal.name }) : t('dialog.add')}
      onClose={() => onClose(false)}
    >
      <form className="form" onSubmit={submit}>
        {!goal.id && (
          <div className="goal-templates" role="group" aria-label={t('templates')}>
            {TEMPLATES.map(([id, months]) => (
              <button
                key={id}
                type="button"
                className="chip"
                onClick={() => {
                  if (nameField.current) nameField.current.value = t(`template.${id}`);
                  if (dateField.current) dateField.current.value = monthsAhead(months);
                  nameField.current?.focus();
                }}
              >
                {t(`template.${id}`)}
              </button>
            ))}
          </div>
        )}
        <label>
          {t('dialog.name')}
          <input
            ref={nameField}
            name="name"
            required
            maxLength={80}
            defaultValue={goal.name}
            placeholder={t('dialog.namePlaceholder')}
          />
        </label>
        <div className="form-row">
          <label>
            {t('dialog.amount', { currency: goalCurrency })}
            <input name="target" required inputMode="decimal" defaultValue={editableText(goal.target ?? '')} />
          </label>
          <label>
            {t('dialog.byOptional')}
            <input ref={dateField} name="date" type="date" defaultValue={goal.date ?? ''} />
          </label>
        </div>
        {owned.length > 0 && (
          <fieldset className="goal-accounts">
            <legend>{t('dialog.accounts')}</legend>
            {owned.map(a => (
              <label className="check" key={a.id}>
                <input
                  type="checkbox"
                  checked={linked.includes(a.id)}
                  onChange={e => setLinked(e.target.checked ? [...linked, a.id] : linked.filter(id => id !== a.id))}
                />
                <span>{a.name}</span>
              </label>
            ))}
          </fieldset>
        )}
        {!linked.length && (
          <label>
            {t('dialog.saved', { currency: goalCurrency })}
            <input name="saved" inputMode="decimal" defaultValue={editableText(goal.saved ?? '')} placeholder="0" />
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={planned} onChange={e => setPlanned(e.target.checked)} />
          <span>{t('dialog.planned')}</span>
        </label>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          {goal.id && (
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => removeGoal(goal.id!), { id: goal.id!, name: goal.name ?? t('dialog.theGoal') })
              }
            >
              <Trash2 size={15} /> {t('dialog.remove')}
            </Button>
          )}
          <Button variant="secondary" type="button" onClick={() => onClose(false)}>
            {t('dialog.cancel')}
          </Button>
          <Button variant="primary" disabled={busy}>
            {busy ? t('dialog.saving') : t('dialog.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
