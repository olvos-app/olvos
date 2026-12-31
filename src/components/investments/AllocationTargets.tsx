// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Allocation targets: how far each asset class is from its target, and what would fix it. Targets start from
// the current mix; entering new money gives a plan that needs no selling. Maths is in shared/investments/allocation.mjs.
import '../../i18n/text/targets';

import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { localDate, shiftMonth } from '../../../shared/core/period.mjs';
import {
  allocationRows,
  currentMix,
  DRIFT_TOLERANCE,
  glideProgress,
  investPlan,
  PLAN_HORIZON,
  planDates,
  planPath,
  targetsOn,
} from '../../../shared/investments/allocation.mjs';
import { classificationBreakdown, classificationHoldings } from '../../../shared/investments/classifications.mjs';
import { perMonthOf, projectLine } from '../../../shared/planning/monthly.mjs';
import { useClassifications } from '../../app/classifications';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useModel } from '../../app/useModel';
import { useRead } from '../../app/useRead';
import {
  applyStrategy,
  getAllocation,
  getMonthlyPlan,
  getStrategies,
  type MonthlyPlanStatus,
  type PlanLine,
  readFailure,
  removeStrategy,
  saveAllocation,
  type SavedTargets,
  saveStrategy,
  type Strategy,
} from '../../lib/api';
import { assetClassName } from '../../lib/assetClasses';
import { monthYear } from '../../lib/dates';
import { combinedHoldings, unvaluedParts, unvaluedReasons } from '../../lib/investments';
import { colorFor, continued } from '../../lib/model';
import { amountText, decimalText, editableText, formatPercent } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Card, Dialog, ReadFailed, useBarWidth } from '../ui/ui';

type Targets = Record<string, number>;
const COMMON = ['Stock', 'ETF', 'Fund', 'Bond', 'Crypto', 'Metal', 'Cash'];
export function AllocationTargets({ values }: { values: Record<string, number> }) {
  const { t } = useTranslation('targets');
  const { data } = useClassifications();
  const model = useModel();
  const { insightsLoading, insightsError } = useData();
  const [dimension, setDimension] = useState('assetClass');
  const current = data?.classifications.find(item => item.id === dimension);
  const perHolding = dimension === 'holding';
  const active = current || perHolding ? dimension : 'assetClass';
  // Per holding: every position held now, as its own group.
  const held = perHolding
    ? combinedHoldings(model.investments, model.insightsFor, model.value).filter(h => h.positions > 0)
    : [];
  const breakdown =
    current && data
      ? classificationBreakdown(
          classificationHoldings(model.investments, model.insightsFor, model.value),
          current,
          data.assignments,
        )
      : null;
  const groups = current
    ? [...current.groups, { id: 'unassigned', name: t('unassigned'), colour: '--chart-other' }]
    : null;
  const options = [
    { value: 'assetClass', label: t('assetClass') },
    { value: 'holding', label: t('perHolding') },
    ...(data?.classifications || []).map(item => ({ value: item.id, label: item.name })),
  ];
  return (
    <TargetMix
      key={active}
      dimension={active}
      values={
        perHolding
          ? Object.fromEntries(held.map(h => [h.key, h.value]))
          : breakdown
            ? Object.fromEntries(breakdown.rows.map(row => [row.id, row.value ?? 0]))
            : values
      }
      groups={
        perHolding
          ? held.map((h, i) => ({ id: h.key, name: h.symbol || h.name, colour: `--chart-${(i % 8) + 1}` }))
          : groups
      }
      noun={perHolding ? 'holdingsOff' : undefined}
      place={current ? null : line => placeLine(line, perHolding ? held : null, model.investments)}
      // A part with no known value, or figures still loading or failed, would make the rest look like the whole.
      incomplete={
        insightsLoading ||
        !!insightsError ||
        unvaluedParts(model.investments, model.insightsFor, model.value) > 0 ||
        (!!current && !!breakdown?.unknown)
      }
      // Named only when nothing else blocks the card (figures loading or failed, a grouping's unknown part); then the
      // general reason is said instead, so a named fund is never taken for the whole cause.
      missing={
        insightsLoading || insightsError || (current && breakdown?.unknown)
          ? undefined
          : unvaluedReasons(model.investments, model.insightsFor, model.value)
      }
      picker={<SelectField label={t('dimension')} value={active} onChange={setDimension} options={options} />}
    />
  );
}

/**
 * Where a monthly plan line's money goes in the targets shown, and how much of it is yours: by asset class, or the one
 * holding it buys (per holding). Null when that can't be told: a line for an account outside this view, accounts owned
 * in different shares, or a holding matched by none or by more than one row (a ticker on two listings).
 */
function placeLine(
  line: PlanLine,
  held: { key: string; symbol: string | null; isin: string | null }[] | null,
  accounts: Account[],
): { key: string; share: number } | null {
  const ids = line.accountIds ?? [];
  const mine = ids.map(id => accounts.find(account => account.id === id));
  if (mine.some(account => !account)) return null;
  const shares = new Set(mine.map(account => account!.share ?? 100));
  if (shares.size > 1) return null;
  const share = ids.length ? [...shares][0] / 100 : 1;
  if (!held) return line.assetClass ? { key: line.assetClass, share } : null;
  const symbol = (row: { symbol: string | null }) =>
    !!line.symbol && row.symbol?.toUpperCase() === line.symbol.toUpperCase();
  // An ISIN decides when both sides have one; the ticker only stands in where one side has none.
  const matches = held.filter(row => (line.isin && row.isin ? row.isin === line.isin : symbol(row)));
  return matches.length === 1 ? { key: matches[0].key, share } : null;
}

function TargetMix({
  values,
  dimension,
  groups,
  picker,
  incomplete,
  missing,
  noun,
  place,
}: {
  values: Record<string, number>;
  dimension: string;
  groups: { id: string; name: string; colour: string }[] | null;
  picker: React.ReactNode;
  incomplete: boolean;
  /** What can't be valued, by name, so the card says why and where to fix it. */
  missing?: ReturnType<typeof unvaluedReasons>;
  /** How drifting rows are named in the subtitle, when not asset classes or groups. */
  noun?: 'holdingsOff';
  /** Which group a monthly plan line buys into and your share of it, or null when that can't be told. */
  place: ((line: PlanLine) => { key: string; share: number } | null) | null;
}) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('targets');
  const { format, currency, hidden } = usePreferences();
  const [saved, setSaved] = useState<SavedTargets | null>(null);
  const [editing, setEditing] = useState(false);
  const [money, setMoney] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  // Said when the saved strategies are there but can't be read, so none is never shown for them.
  const [strategiesLost, setStrategiesLost] = useState('');
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    let live = true;
    getStrategies(dimension)
      .then(data => {
        if (!live) return;
        setStrategies(data.strategies);
        setStrategiesLost('');
      })
      .catch(failure => {
        if (!live) return;
        setStrategies([]);
        setStrategiesLost(readFailure(failure, ''));
      });
    return () => {
      live = false;
    };
  }, [dimension, attempt]);
  const retryRead = () => setAttempt(n => n + 1);
  const nameOf = (key: string) =>
    groups?.find(group => group.id === key)?.name ??
    // A holding's own key says nothing to a reader: it has a target and is no longer held.
    (dimension === 'holding' ? t('noLongerHeld') : assetClassName(key));
  const colourOf = (key: string) =>
    groups ? `var(${groups.find(group => group.id === key)?.colour || '--chart-other'})` : colorFor(nameOf(key));
  useEffect(() => {
    let live = true;
    getAllocation(dimension)
      .then(data => {
        if (live) {
          setSaved(data);
          setError('');
        }
      })
      .catch((failure: Error) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, [dimension, attempt]);
  if (!saved) {
    return (
      <Card title={t('title')}>
        {picker}
        {error ? (
          <p className="alert error" role="alert">
            {error}{' '}
            <Button variant="secondary" onClick={() => setAttempt(attempt + 1)}>
              {t('retry')}
            </Button>
          </p>
        ) : (
          <p role="status">{t('loading')}</p>
        )}
      </Card>
    );
  }
  const today = localDate();
  // Today's targets: as saved, or partway along the mix they move to.
  const targets = targetsOn(saved, today);
  const progress = glideProgress(saved, today);
  const empty = !Object.keys(saved.targets).length;
  const rows = incomplete ? [] : allocationRows(values, targets);
  const off = rows.filter(r => r.off).length;
  const amount = Number(amountText(money));
  const plan = !incomplete && amount > 0 ? investPlan(values, targets, amount) : null;
  const short = (n: number) => format(n, undefined, { compact: true });
  return (
    <>
      <Card
        title={t('title')}
        subtitle={
          empty
            ? t('decide')
            : incomplete
              ? missing?.atCost.length && !missing.noValue.length && !missing.noRate.length
                ? t('someAtCost')
                : t('someUnknown')
              : off
                ? t(noun ?? (groups ? 'groupsOff' : 'classesOff'), { count: off, points: DRIFT_TOLERANCE })
                : t('within', { points: DRIFT_TOLERANCE })
        }
        notes={empty ? [t('fromMix')] : undefined}
        action={
          <span className="saved-plan-actions">
            {(!empty || strategies.length > 0) && (
              <button className="text-button" onClick={() => setChoosing(true)}>
                {t('strategies.button')}
              </button>
            )}
            {empty ? (
              <Button onClick={() => setEditing(true)}>{t('set')}</Button>
            ) : (
              <button className="text-button" onClick={() => setEditing(true)}>
                {t('edit')}
              </button>
            )}
          </span>
        }
      >
        {picker}
        {saved.glide && progress !== null && (
          <p className="form-hint">
            {t('gliding', { year: saved.glide.until.slice(0, 4), progress: Math.round(progress * 100) })}
          </p>
        )}
        {strategiesLost && <ReadFailed what={t('strategies.title')} failed={strategiesLost} onRetry={retryRead} />}
        {incomplete && <MissingValues missing={missing} />}
        {empty
          ? null
          : !incomplete && (
              <>
                <div className="budget-grid">
                  {rows.map(r => {
                    const buy = plan ? (plan[r.key] ?? 0) : r.trade;
                    return (
                      <div className="allocation-row" key={r.key}>
                        <span className="category-name">
                          <i style={{ background: colourOf(r.key) }} />
                          {nameOf(r.key)}
                        </span>
                        <strong className={`num${r.off ? ' negative' : ''}`}>
                          {hidden ? '••%' : formatPercent(r.percent, 0)} <small>{t('of', { target: r.target })}</small>
                        </strong>
                        <span className="usual-bars" aria-hidden="true">
                          {!hidden && <span style={{ width: barWidth(r.percent, 100), background: colourOf(r.key) }} />}
                          <span className="usual-mark" style={{ insetInlineStart: `${r.target}%` }} />
                        </span>
                        <small className="muted">
                          {Math.abs(buy) < 1
                            ? plan
                              ? t('nothingToAdd')
                              : t('onTarget')
                            : t(buy > 0 ? 'buy' : 'sell', { amount: short(Math.abs(buy)) })}
                        </small>
                      </div>
                    );
                  })}
                </div>
                <label className="plan-field allocation-money">
                  {t('newMoney')}
                  <span className="plan-input">
                    <input
                      inputMode="decimal"
                      aria-label={t('newMoneyLabel')}
                      placeholder="0"
                      value={money}
                      onChange={e => setMoney(e.target.value)}
                    />
                    <span>{currency}</span>
                  </span>
                </label>
                {place && (
                  <PlanPath
                    values={values}
                    // Targets that glide move on with the months, so the walk compares against each month's mix.
                    targets={day => targetsOn(saved, day)}
                    place={place}
                    nameOf={nameOf}
                  />
                )}
              </>
            )}
      </Card>
      {choosing && (
        <StrategiesDialog
          dimension={dimension}
          saved={saved}
          strategies={strategies}
          nameOf={nameOf}
          onStrategies={setStrategies}
          onUsed={next => {
            setSaved(next);
            setChoosing(false);
          }}
          onClose={() => setChoosing(false)}
        />
      )}
      {editing && (
        <TargetsDialog
          values={values}
          targets={empty && !incomplete ? currentMix(values) : targets}
          glide={saved.glide ?? null}
          dimension={dimension}
          nameOf={nameOf}
          keys={groups?.map(group => group.id)}
          onClose={next => {
            setEditing(false);
            if (next) setSaved(next);
          }}
        />
      )}
    </>
  );
}

/**
 * What the plan invests in each calendar month from this one, by its schedule (buy dates, minimum trades, reserves,
 * start months), in the reporting currency at each line's place. This month counts only buys still to come: one after
 * today, after the last buy recorded as a holding, and not in a month already logged.
 */
function planFlows(
  status: MonthlyPlanStatus,
  lines: PlanLine[],
  place: (line: PlanLine) => { key: string; share: number } | null,
  today: string,
): Record<string, number>[] {
  const flows: Record<string, number>[] = Array.from({ length: PLAN_HORIZON }, () => ({}));
  const add = (i: number, key: string, amount: number) => {
    if (amount > 0) flows[i][key] = (flows[i][key] ?? 0) + amount;
  };
  for (const row of lines) {
    const placed = place(row);
    const native = status.nativeLines.find(line => line.id === row.id);
    if (!placed || !native) continue;
    const factor = row.toLine ? 1 / row.toLine : 1;
    // From this month on, with the reserve this month began with; a logged month is taken as it was.
    const line = { ...native, startMonth: status.month };
    const log = row.logged ? { [status.month]: { [row.id]: row.amount * (row.toLine ?? 1) } } : {};
    const after = [today, ...row.recorded.map(r => r.upTo)].sort().at(-1)!;
    projectLine(line, log, status.month, PLAN_HORIZON).forEach((month, i) => {
      const amount =
        i > 0
          ? month.amount
          : month.logged
            ? 0
            : month.buys.filter(buy => buy.date > after).reduce((sum, buy) => sum + buy.amount, 0);
      add(i, placed.key, amount * factor * placed.share);
    });
  }
  // Lines that begin later follow their own start and reserve.
  for (const line of status.later ?? []) {
    const placed = place(line as unknown as PlanLine);
    if (!placed || line.factor === null) continue;
    projectLine(line, {}, status.month, PLAN_HORIZON).forEach((month, i) =>
      add(i, placed.key, month.amount * line.factor! * placed.share),
    );
  }
  return flows;
}

/** Where the saved monthly plan takes the mix, if prices stay as they are and nothing is sold. */
function PlanPath({
  values,
  targets,
  place,
  nameOf,
}: {
  values: Record<string, number>;
  /** The target mix on a date (targets that glide move with it). */
  targets: (day: string) => Targets;
  place: (line: PlanLine) => { key: string; share: number } | null;
  nameOf: (key: string) => string;
}) {
  const { t } = useTranslation('targets');
  const { format, currency, hidden } = usePreferences();
  const plan = useRead(() => getMonthlyPlan(currency), ['plan', currency]);
  if (plan.failed && !plan.data) {
    return (
      <section className="plan-path" aria-label={t('plan.title')}>
        <p className="alert error" role="alert">
          {t('plan.failed')}{' '}
          <Button variant="secondary" onClick={plan.retry}>
            {t('plan.retry')}
          </Button>
        </p>
      </section>
    );
  }
  const lines = (plan.data?.rows ?? []).filter(line => line.perBuy > 0);
  const later = (plan.data?.later ?? []).filter(line => line.perBuy > 0);
  // No plan yet, or still reading: nothing to say, and no space held for it.
  if (!plan.data || (!lines.length && !later.length)) return null;
  // A steady month of each line, in the reporting currency; a line with no rate, or none that can be placed, is unknown.
  const unconverted =
    plan.data.currency !== currency || lines.some(line => line.unconverted) || later.some(line => line.factor === null);
  const steady = [
    ...lines.map(line => ({ line, factor: 1 })),
    ...later.map(line => ({ line: line as unknown as PlanLine, factor: line.factor ?? 0 })),
  ];
  const unplaced = steady.filter(({ line }) => place(line) === null).length;
  const monthly: Record<string, number> = {};
  for (const { line, factor } of steady) {
    const placed = place(line);
    if (placed) {
      monthly[placed.key] = (monthly[placed.key] ?? 0) + line.perBuy * perMonthOf(line) * factor * placed.share;
    }
  }
  // Month n of the projection ends on the last day of this month plus n - 1; glide targets are read on that day.
  const status = plan.data;
  const endOf = (n: number) => shiftMonth(status.month, n - 1);
  const dates = planDates(status.month, localDate());
  const path =
    unconverted || unplaced
      ? null
      : planPath(
          values,
          (n: number) => targets(dates[n]),
          monthly,
          PLAN_HORIZON,
          planFlows(status, lines, place, localDate()),
        );
  const when = (n: number) => (n === 1 ? t('plan.thisMonth') : t('plan.inMonth', { month: monthYear(endOf(n)) }));
  const furthest = path?.split.find(row => Math.abs(row.share - row.target) > DRIFT_TOLERANCE);
  const points = DRIFT_TOLERANCE;
  return (
    <section className="plan-path" aria-label={t('plan.title')}>
      <h4>{t('plan.title')}</h4>
      {unconverted ? (
        <p className="muted">{t('plan.unconverted')}</p>
      ) : unplaced ? (
        <p className="muted">{t('plan.unplaced', { count: unplaced })}</p>
      ) : (
        path && (
          <>
            <p>
              <strong>
                {path.now
                  ? path.months === null
                    ? t('plan.stays', { points, when: monthYear(endOf(PLAN_HORIZON)) })
                    : t('plan.leaves', { when: when(path.months), points })
                  : path.months === null
                    ? t('plan.never', { points, when: monthYear(endOf(PLAN_HORIZON)) })
                    : t('plan.back', { when: when(path.months), points })}
              </strong>
            </p>
            {furthest && (
              <p className="muted">
                {t('plan.puts', {
                  share: hidden ? '••%' : formatPercent(furthest.share, 0),
                  name: nameOf(furthest.key),
                  target: furthest.target,
                })}
              </p>
            )}
            <small className="muted">{t('plan.assumes', { amount: format(path.perMonth) })}</small>
          </>
        )
      )}
    </section>
  );
}

function TargetsDialog({
  values,
  targets,
  glide,
  onClose,
  dimension,
  nameOf,
  keys: availableKeys,
}: {
  values: Record<string, number>;
  targets: Targets;
  glide: SavedTargets['glide'] | null;
  onClose: (saved?: SavedTargets) => void;
  dimension: string;
  nameOf: (key: string) => string;
  keys?: string[];
}) {
  const { t } = useTranslation('targets');
  const { t: tc } = useTranslation('common');
  const asText = (mix: Targets) => Object.fromEntries(Object.entries(mix).map(([k, v]) => [k, editableText(v)]));
  const [draft, setDraft] = useState<Record<string, string>>(asText(targets));
  const [gliding, setGliding] = useState(Boolean(glide));
  const [year, setYear] = useState(glide ? glide.until.slice(0, 4) : String(new Date().getFullYear() + 10));
  const [end, setEnd] = useState<Record<string, string>>(asText(glide?.targets ?? targets));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Every saved target has its field, also one for something no longer held: it still counts towards the 100%.
  const keys = [
    ...new Set([
      ...(availableKeys ?? Object.keys(values)),
      ...Object.keys(targets),
      ...Object.keys(glide?.targets ?? {}),
      ...(availableKeys ? [] : COMMON),
    ]),
  ];
  // The fields keep their text as typed; it is read each time it is used, so half-typed text is never rewritten.
  const sumOf = (mix: Record<string, string>) =>
    Object.values(mix).reduce((s, v) => s + (Number(decimalText(v)) || 0), 0);
  const total = sumOf(draft);
  const endTotal = sumOf(end);
  // Text that isn't a number is never counted as 0%: the targets can't be saved until it is one.
  const unreadable = (text: string | undefined) => !!text?.trim() && !Number.isFinite(Number(decimalText(text)));
  const anyUnreadable = keys.some(key => unreadable(draft[key]) || (gliding && unreadable(end[key])));
  const exact = !anyUnreadable && Math.abs(total - 100) < 0.01 && (!gliding || Math.abs(endTotal - 100) < 0.01);
  const numbers = (mix: Record<string, string>) =>
    Object.fromEntries(Object.entries(mix).map(([k, v]) => [k, Number(decimalText(v)) || 0]));
  async function save(clear = false) {
    setSaving(true);
    setError('');
    try {
      onClose(
        await saveAllocation(
          clear ? {} : numbers(draft),
          dimension,
          clear || !gliding ? null : { until: `${year}-12-31`, targets: numbers(end) },
        ),
      );
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <Dialog title={t('title')} onClose={() => onClose()} guard>
      <p className={exact ? 'muted' : 'negative'} role="status">
        {anyUnreadable
          ? tc('notNumber')
          : Math.abs(total - 100) < 0.01
            ? t('addsUp')
            : total < 100
              ? t('addsUpLeft', { total: Math.round(total * 100) / 100, left: Math.round((100 - total) * 100) / 100 })
              : t('addsUpOver', { total: Math.round(total * 100) / 100 })}
        {gliding && Math.abs(endTotal - 100) >= 0.01 && (
          <> {t('endAddsUp', { year, total: Math.round(endTotal * 100) / 100 })}</>
        )}
      </p>
      <div className="glide-switch">
        <label className="check">
          <input type="checkbox" checked={gliding} onChange={e => setGliding(e.target.checked)} />
          <span>{t('glide')}</span>
        </label>
        {gliding && (
          <input
            className="glide-year"
            inputMode="numeric"
            aria-label={t('glideYear')}
            value={year}
            maxLength={4}
            onChange={e => setYear(e.target.value.replace(/\D/g, ''))}
          />
        )}
      </div>
      {gliding && <p className="form-hint">{t('glideHint')}</p>}
      <div className={`budget-fields${gliding ? ' gliding' : ''}`}>
        {gliding && (
          <div className="glide-head" aria-hidden="true">
            <span />
            <small>{t('now')}</small>
            <small>{t('by', { year })}</small>
          </div>
        )}
        {keys.map(key => (
          <label key={key} className="plan-field budget-field">
            <span>{nameOf(key)}</span>
            <span className="plan-input">
              <input
                inputMode="decimal"
                aria-label={t('targetFor', { name: nameOf(key) })}
                aria-invalid={unreadable(draft[key]) || undefined}
                value={draft[key] ?? ''}
                onChange={e => setDraft({ ...draft, [key]: e.target.value })}
              />
              <span>%</span>
            </span>
            {gliding && (
              <span className="plan-input">
                <input
                  inputMode="decimal"
                  aria-label={t('targetByFor', { name: nameOf(key), year })}
                  aria-invalid={unreadable(end[key]) || undefined}
                  value={end[key] ?? ''}
                  onChange={e => setEnd({ ...end, [key]: e.target.value })}
                />
                <span>%</span>
              </span>
            )}
          </label>
        ))}
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        <Button variant="secondary" disabled={saving} onClick={() => void save(true)}>
          {t('clear')}
        </Button>
        <Button variant="secondary" onClick={() => onClose()}>
          {t('cancel')}
        </Button>
        <Button variant="primary" disabled={saving || !exact} onClick={() => void save()}>
          {saving ? t('saving') : t('save')}
        </Button>
      </div>
    </Dialog>
  );
}

type Percents = Record<string, number>;
/** Same percentages for the same groups. */
const sameTargets = (a: Percents, b: Percents) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);

function StrategiesDialog({
  dimension,
  saved,
  strategies,
  nameOf,
  onStrategies,
  onUsed,
  onClose,
}: {
  dimension: string;
  saved: SavedTargets;
  strategies: Strategy[];
  nameOf: (key: string) => string;
  onStrategies: (next: Strategy[]) => void;
  onUsed: (next: SavedTargets) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('targets');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasTargets = Object.keys(saved.targets).length > 0;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    run(async () => {
      const glide = saved.glide ? { until: saved.glide.until, targets: saved.glide.targets } : null;
      const { strategy } = await saveStrategy({ name, dimension, targets: saved.targets, glide });
      onStrategies(
        strategies.some(s => s.id === strategy.id)
          ? strategies.map(s => (s.id === strategy.id ? strategy : s))
          : [...strategies, strategy],
      );
      setName('');
    });
  const describe = (s: Strategy) =>
    Object.entries(s.targets)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([key, percent]) => t('strategies.part', { name: nameOf(key), percent }))
      .join(', ');
  return (
    <Dialog title={t('strategies.title')} onClose={onClose}>
      <div className="form">
        <p className="muted">{t('strategies.intro')}</p>
        {strategies.length ? (
          <ul className="life-events">
            {strategies.map(s => {
              const inUse =
                sameTargets(s.targets, saved.targets) &&
                (s.glide?.until ?? null) === (saved.glide?.until ?? null) &&
                sameTargets(s.glide?.targets ?? {}, saved.glide?.targets ?? {});
              return (
                <li key={s.id}>
                  <div>
                    <strong>{s.name}</strong>
                    <small className="muted">
                      {describe(s)}
                      {s.glide ? `, ${continued(t('strategies.moves', { year: s.glide.until.slice(0, 4) }))}` : ''}
                    </small>
                  </div>
                  {inUse ? (
                    <span className="chip">{t('strategies.inUse')}</span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      aria-label={t('strategies.useLabel', { name: s.name })}
                      onClick={() => void run(async () => onUsed(await applyStrategy(s.id)))}
                    >
                      {t('strategies.use')}
                    </Button>
                  )}
                  <button
                    className="icon-btn"
                    aria-label={t('strategies.remove', { name: s.name })}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await removeStrategy(s.id);
                        onStrategies(strategies.filter(x => x.id !== s.id));
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">{t('strategies.none')}</p>
        )}
        {hasTargets ? (
          <form
            className="strategy-save"
            onSubmit={event => {
              event.preventDefault();
              void save();
            }}
          >
            <label>
              {t('strategies.name')}
              <input
                required
                maxLength={60}
                value={name}
                placeholder={t('strategies.namePlaceholder')}
                onChange={event => setName(event.target.value)}
              />
            </label>
            <Button variant="primary" disabled={busy || !name.trim()}>
              {t('strategies.save')}
            </Button>
            <small className="muted">{t('strategies.saveHint')}</small>
          </form>
        ) : (
          <p className="form-hint">{t('strategies.noTargets')}</p>
        )}
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <div className="form-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            {t('strategies.close')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Why drift and trades can't be shown: the holdings at what was paid (each opens its page to add a price), the values
 *  not known and the accounts with no rate; the general reason while figures load or when nothing is named. */
function MissingValues({ missing }: { missing?: ReturnType<typeof unvaluedReasons> }) {
  const { t } = useTranslation('targets');
  const { navigate } = useRoute();
  const named = !!missing && missing.atCost.length + missing.noValue.length + missing.noRate.length > 0;
  if (!named) return <p role="status">{t('incomplete')}</p>;
  return (
    <div role="status" className="targets-missing">
      {missing.atCost.length > 0 && (
        <p>
          {t('missing.atCost', { count: missing.atCost.length })}{' '}
          {missing.atCost.map((holding, i) => (
            <span key={holding.key}>
              {i > 0 && ', '}
              <button
                type="button"
                className="text-button inline"
                aria-label={t('missing.openHolding', { name: holding.name })}
                onClick={() => navigate('investments', 'holding', { key: holding.key })}
              >
                {holding.name}
              </button>
            </span>
          ))}
        </p>
      )}
      {missing.noValue.length > 0 && <p>{t('missing.noValue', { names: missing.noValue.join(', ') })}</p>}
      {missing.noRate.length > 0 && <p>{t('missing.noRate', { names: missing.noRate.join(', ') })}</p>}
      {missing.noValue.length + missing.noRate.length > 0 && <p>{t('missing.wait')}</p>}
    </div>
  );
}
