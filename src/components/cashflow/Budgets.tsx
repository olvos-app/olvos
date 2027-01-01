// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Monthly budgets: spent and left per category, set up in one step from what you usually spend. Warnings come
// from the limit alone, so a bill paid early never reads as overspending; the bar's marker shows the date.
import '../../i18n/text/budgets';

import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type BudgetItem, type BudgetStatus, getBudgets, peek, saveBudgets } from '../../lib/api';
import { categoryName } from '../../lib/categoryName';
import { monthLong, monthShort } from '../../lib/dates';
import { colorFor } from '../../lib/model';
import { amountText } from '../../lib/numbers.mjs';
import { Button } from '../ui/primitives/button';
import { Card, Dialog, PendingNote, ReadFailed, Segmented, Switch, useBarWidth } from '../ui/ui';

/** Budgets for the month the selected period starts in. */
export function useBudgets() {
  const { period, revision } = useData();
  const { currency, fx } = usePreferences();
  const month = period.start.slice(0, 7);
  // A revisit starts from the read kept in memory, so the card never flashes a placeholder; a failed read says so,
  // and another month's answer is never shown under this one.
  const read = useRead(
    () => getBudgets({ month, currency }),
    [month, currency],
    () => peek<BudgetStatus>('budgets', { month, currency }) ?? null,
    [fx?.date ?? null, revision],
  );
  return { data: read.data, failed: read.failed, load: read.retry };
}

export function budgetSummary(t: TFunction<'budgets'>, data: BudgetStatus, format: (n: number) => string) {
  const month = monthLong(data.month);
  if (data.limit === null) return t('carryUnknownSummary', { month });
  const over = data.items.filter(i => i.state === 'over').length;
  const left = data.limit - data.spent;
  return [
    data.items.some(i => i.lacking)
      ? t('leftUnknownSummary', { month, spent: format(data.spent), limit: format(data.limit) })
      : left >= 0
        ? t('leftOf', { month, left: format(left), limit: format(data.limit) })
        : t('overBy', { month, over: format(-left), limit: format(data.limit) }),
    over ? t('overBudget', { count: over }) : '',
  ]
    .filter(Boolean)
    .join(', ');
}

export function BudgetRow({ item, elapsed, onClick }: { item: BudgetItem; elapsed: number; onClick?: () => void }) {
  const { t } = useTranslation('budgets');
  const { format, hidden } = usePreferences();
  return (
    <button
      className="usual-row"
      disabled={!onClick}
      onClick={onClick}
      title={onClick ? t('showTransactions', { category: categoryName(item.category) }) : undefined}
    >
      <span className="category-name">
        <i style={{ background: colorFor(item.category) }} />
        {categoryName(item.category)}
      </span>
      {/* Over or nearly there is a state worth a pill; on track is just the amount left. */}
      {item.left === null ? (
        <span className={`usual-change ${item.state === 'over' ? 'status error' : 'muted'}`}>
          {item.state === 'over' && <i />}
          {t(item.state === 'over' ? 'overKnown' : item.carry === null ? 'carryUnknown' : 'leftUnknown')}
        </span>
      ) : item.state === 'ok' ? (
        <span className="usual-change num">{t('left', { amount: format(item.left) })}</span>
      ) : (
        <span className={`usual-change status num ${item.state === 'over' ? 'error' : 'configured'}`}>
          <i />
          {item.left >= 0 ? t('left', { amount: format(item.left) }) : t('over', { amount: format(-item.left) })}
        </span>
      )}
      <span className="usual-bars" aria-hidden="true">
        <span
          style={{
            width: hidden ? 0 : `${Math.max(0, Math.min(100, item.share * 100))}%`,
            background:
              item.state === 'over'
                ? 'var(--negative)'
                : item.state === 'near'
                  ? 'var(--warning)'
                  : colorFor(item.category),
          }}
        />
        {elapsed > 0 && elapsed < 1 && (
          <span className="usual-mark" style={{ insetInlineStart: `${elapsed * 100}%` }} />
        )}
      </span>
      <small className="muted">
        {t('spentOf', { spent: format(item.spent), limit: item.limit === null ? t('unknown') : format(item.limit) })}
        {item.pending !== 0 && item.pending !== undefined && (
          <span className="budget-pending">
            <PendingNote value={item.pending} format={format} />
          </span>
        )}
        {item.rollover && item.carry !== 0 && (
          <span className="budget-carry">
            {item.carry === null
              ? t('carryUnknown')
              : t('carried', { amount: format(item.carry, undefined, { sign: true }) })}
          </span>
        )}
      </small>
    </button>
  );
}

/** Earlier months against today's limits, so it's clear whether a budget is realistic. */
function BudgetHistory({ history }: { history: BudgetStatus['history'] }) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('budgets');
  const { format, hidden } = usePreferences();
  if (history.length < 2) return null;
  const within = history.filter(h => h.spent <= h.limit).length;
  const max = Math.max(1, ...history.map(h => Math.max(h.spent, h.limit)));
  return (
    <details className="recurring-stopped">
      <summary>{t('within', { within, count: history.length })}</summary>
      <ul className="budget-history">
        {history.map(h => (
          <li key={h.month}>
            <span>{monthShort(h.month)}</span>
            <span className="usual-bars" aria-hidden="true">
              <span
                style={{
                  width: barWidth(h.spent, max),
                  background: h.spent > h.limit ? 'var(--negative)' : 'var(--data)',
                }}
              />
              {!hidden && (
                <span
                  className="usual-mark"
                  style={{ insetInlineStart: `${Math.max(0, Math.min(100, (h.limit / max) * 100))}%` }}
                />
              )}
            </span>
            <small className={`num${h.spent > h.limit ? ' negative' : ' muted'}`}>{format(h.spent)}</small>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function BudgetsCard({ onCategory }: { onCategory: (name: string) => void }) {
  const { t } = useTranslation('budgets');
  const { format, currency } = usePreferences();
  const { data, failed, load } = useBudgets();
  const [editing, setEditing] = useState(false);
  if (!data) {
    return failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} failed={failed} onRetry={load} />
      </Card>
    ) : (
      // While it is read: the short shape most people see, so the card doesn't appear from nothing and push the page
      // down. The button waits for what it suggests from.
      <Card
        title={t('title')}
        className="card-offer"
        notes={[t('decide')]}
        bodyClass=""
        action={<Button disabled>{t('set')}</Button>}
      >
        {null}
      </Card>
    );
  }
  const empty = !data.items.length;
  return (
    <>
      <Card
        title={t('title')}
        // Nothing set yet: the name and the one button, with the why behind the info mark.
        className={empty && !failed ? 'card-offer' : undefined}
        subtitle={
          failed ? (
            <ReadFailed what={t('readWhat')} failed={failed} onRetry={load} />
          ) : empty ? (
            // Budgets are set but can't be shown in this currency: said, not offered as if there were none.
            data.unrated ? (
              t('unrated', { currency: data.unrated })
            ) : undefined
          ) : (
            budgetSummary(t, data, format)
          )
        }
        notes={empty ? [t('decide'), Object.keys(data.suggested).length ? t('fromUsual') : t('pickLimit')] : undefined}
        bodyClass={empty ? '' : undefined}
        action={
          empty ? (
            <Button onClick={() => setEditing(true)}>{t('set')}</Button>
          ) : (
            <button className="text-button" onClick={() => setEditing(true)}>
              {t('edit')}
            </button>
          )
        }
      >
        {empty ? null : (
          <>
            <div className="budget-grid">
              {data.items.map(item => (
                <BudgetRow
                  key={item.category}
                  item={item}
                  elapsed={data.elapsed}
                  onClick={data.model === 'flexible' ? undefined : () => onCategory(item.category)}
                />
              ))}
            </div>
            {data.model === 'flexible' && data.billsMonthly > 0 && (
              <p className="form-hint">{t('billsAside', { amount: format(data.billsMonthly) })}</p>
            )}
            {data.unbudgeted > 0 && <p className="form-hint">{t('unbudgeted', { amount: format(data.unbudgeted) })}</p>}
            {!!data.unconverted && (
              <p className="muted" role="note">
                {t('unconverted', { count: data.unconverted })}
              </p>
            )}
            <BudgetHistory history={data.history} />
          </>
        )}
      </Card>
      {editing && (
        <BudgetDialog
          data={data}
          currency={currency}
          onClose={saved => {
            setEditing(false);
            if (saved) load();
          }}
        />
      )}
    </>
  );
}

/** Typed text that isn't an amount of zero or more; an empty field is no budget, not a mistake. */
const unreadable = (text: string) => Boolean(text.trim()) && !(Number(amountText(text)) >= 0);

function BudgetDialog({
  data,
  currency,
  onClose,
}: {
  data: BudgetStatus;
  currency: string;
  onClose: (saved: boolean) => void;
}) {
  const { t } = useTranslation('budgets');
  const { t: common } = useTranslation();
  const { format } = usePreferences();
  const compact = (n: number) => format(n, undefined, { compact: true });
  const rounded = (n: number) => String(Math.round(n * 100) / 100);
  const current = Object.fromEntries(Object.entries(data.saved.limits).map(([c, n]) => [c, rounded(n)]));
  const suggested = Object.fromEntries(Object.entries(data.suggested).map(([c, n]) => [c, String(n)]));
  const [limits, setLimits] = useState<Record<string, string>>(Object.keys(current).length ? current : suggested);
  const [model, setModel] = useState(data.model);
  const [rollovers, setRollovers] = useState(data.saved.rollovers);
  const [flexibleRollover, setFlexibleRollover] = useState(data.saved.flexibleRollover);
  const [flexible, setFlexible] = useState(
    data.saved.flexible ? rounded(data.saved.flexible) : String(data.flexibleSuggested || ''),
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Marked once a save was tried: text that isn't an amount, said at its own field.
  const [tried, setTried] = useState(false);
  const wrong = (text = '') => tried && unreadable(text);
  // Categories you spend on first, then the rest.
  const order = [...data.categories].sort((a, b) => (data.suggested[b] ?? 0) - (data.suggested[a] ?? 0));
  const total = Object.values(limits).reduce((s, v) => s + (Number(amountText(v)) || 0), 0);
  async function save(form: Element | null) {
    setError('');
    const typed = model === 'flexible' ? [flexible] : Object.values(limits);
    if (typed.some(unreadable)) {
      setTried(true);
      // After the marks are drawn, also when the same field is refused again.
      requestAnimationFrame(() => form?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSaving(true);
    try {
      // The fields keep their text as typed; it is read once, here.
      await saveBudgets({
        currency,
        limits: Object.fromEntries(Object.entries(limits).map(([category, text]) => [category, amountText(text)])),
        model,
        flexible: amountText(flexible),
        rollovers,
        flexibleRollover,
        month: data.month,
      });
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <Dialog title={t('dialog')} onClose={() => onClose(false)} guard>
      <Segmented
        label={t('type')}
        value={model}
        onChange={setModel}
        options={[
          { value: 'categories', label: t('byCategory') },
          { value: 'flexible', label: t('oneNumber') },
        ]}
      />
      {model === 'flexible' ? (
        <>
          <p className="muted">
            {data.billsMonthly > 0
              ? t('oneNumberIntroBills', { amount: format(data.billsMonthly) })
              : t('oneNumberIntro')}
          </p>
          <label className="plan-field budget-field">
            <span>
              {t('monthlySpending')}
              {data.flexibleSuggested > 0 && <small>{t('usually', { amount: compact(data.flexibleSuggested) })}</small>}
            </span>
            <span className="plan-input">
              <input
                inputMode="decimal"
                aria-label={t('monthlySpending')}
                value={flexible}
                aria-invalid={wrong(flexible) || undefined}
                aria-describedby={wrong(flexible) ? 'budget-error' : undefined}
                onChange={e => setFlexible(e.target.value)}
              />
              <span>{currency}</span>
            </span>
          </label>
          {wrong(flexible) && (
            <small className="form-error" id="budget-error" role="alert">
              {common('notNumber')}
            </small>
          )}
          <RolloverSwitch
            category={t('monthlySpending')}
            checked={flexibleRollover.rollover}
            onChange={rollover => setFlexibleRollover({ rollover })}
          />
        </>
      ) : (
        <>
          <p className="muted">
            {t('summary', {
              count: Object.values(limits).filter(v => Number(amountText(v)) > 0).length,
              total: format(total),
            })}
          </p>
          <div className="budget-fields">
            {order.map(category => (
              <div key={category} className="budget-editor-row">
                <label className="plan-field budget-field">
                  <span>
                    {categoryName(category)}
                    {data.suggested[category] ? (
                      <small>{t('usually', { amount: compact(data.suggested[category]) })}</small>
                    ) : null}
                  </span>
                  <span className="plan-input">
                    <input
                      inputMode="decimal"
                      aria-label={t('categoryBudget', { category: categoryName(category) })}
                      value={limits[category] ?? ''}
                      aria-invalid={wrong(limits[category]) || undefined}
                      aria-describedby={
                        wrong(limits[category]) ? `budget-error-${category.replace(/\W+/g, '-')}` : undefined
                      }
                      onChange={e => setLimits({ ...limits, [category]: e.target.value })}
                    />
                    <span>{currency}</span>
                  </span>
                </label>
                {wrong(limits[category]) && (
                  <small className="form-error" id={`budget-error-${category.replace(/\W+/g, '-')}`} role="alert">
                    {common('notNumber')}
                  </small>
                )}
                <RolloverSwitch
                  category={categoryName(category)}
                  checked={rollovers[category]?.rollover ?? false}
                  onChange={rollover => setRollovers({ ...rollovers, [category]: { rollover } })}
                />
              </div>
            ))}
          </div>
        </>
      )}
      <p className="muted">{t('rolloversStart', { month: monthLong(data.month) })}</p>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={() => onClose(false)}>
          {t('cancel')}
        </Button>
        <Button variant="primary" disabled={saving} onClick={e => void save(e.currentTarget.closest('.dialog'))}>
          {saving ? t('saving') : t('save')}
        </Button>
      </div>
    </Dialog>
  );
}

function RolloverSwitch({
  category,
  checked,
  onChange,
}: {
  category: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation('budgets');
  return (
    <div className="budget-rollover">
      <span>{t('rollOver')}</span>
      <Switch label={t('rollOverLabel', { category })} checked={checked} onChange={onChange} />
    </div>
  );
}
