// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The investment plan's editor: its lines, or a budget split over them by weight.
import '../../i18n/text/monthly';

import { Plus, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { convertMinor } from '../../../shared/core/currency.mjs';
import { currencies } from '../../../shared/core/domain.mjs';
import { currentMix } from '../../../shared/investments/allocation.mjs';
import { EVERY, LAST_DAY, NTH, perMonthOf, splitBudget } from '../../../shared/planning/monthly.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { type PlanEvery, type PlanLineInput, type PlanSplit, saveMonthlyPlan } from '../../lib/api';
import { type Holding, isValued, type Portfolio } from '../../lib/investments';
import { HOW_OFTEN, howOften, howOftenLabel, ordinal, roundIn, weekdayOptions } from '../../lib/planText';
import { InvestmentPicker } from '../investments/InvestmentPicker';
import { NumberInput, unreadableField } from '../ui/NumberInput';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Dialog } from '../ui/ui';

/** How many of your largest valued holdings a first plan starts from. */
const STARTING = 8;

/** What a first plan leaves out: smaller holdings past the largest, and ones with no value to size them by. */
export function leftOut(holdings: Holding[]) {
  const valued = holdings.filter(isValued).length;
  return { more: Math.max(0, valued - STARTING), unvalued: holdings.length - valued };
}

/** A first plan: what you keep each month, split across your largest holdings by size, bought monthly. */
export function startingLines(holdings: Holding[], kept: number): PlanLineInput[] {
  const top = holdings.filter(isValued).slice(0, STARTING);
  const total = top.reduce((s, h) => s + h.value, 0);
  return top.map(h => ({
    name: h.symbol || h.name,
    symbol: h.symbol ?? undefined,
    isin: h.isin ?? undefined,
    accountIds: h.sources.map(source => source.id),
    group: h.sources[0]?.name ?? '',
    assetClass: h.assetClass ?? null,
    every: 'month',
    day: 1,
    perBuy: total ? Math.round(((h.value / total) * kept) / 10) * 10 : 0,
    minTrade: 0,
    reserve: 0,
  }));
}

const EVERY_KEYS = Object.keys(EVERY) as PlanEvery[];
const CURRENCY_CODES = Object.keys(currencies).sort();
export function PlanDialog({
  lines,
  holdings,
  portfolios,
  currency,
  split: savedSplit,
  left,
  onClose,
}: {
  lines: PlanLineInput[];
  /** What a first plan left out, said once at the top. */
  left?: { more: number; unvalued: number } | null;
  holdings: Holding[];
  portfolios: Portfolio[];
  currency: string;
  split: PlanSplit | null;
  onClose: (saved: boolean) => void;
}) {
  const { t } = useTranslation('monthly');
  const { format, fx } = usePreferences();
  const { workspace } = useData();
  const [rows, setRows] = useState<PlanLineInput[]>(lines.length ? lines : [blank()]);
  // Each line is bought in its own currency, the plan's unless chosen. Today's rates turn a budget (in the plan's
  // currency) into each line's, and each line back into the plan's for the total; without a rate, as they are.
  const lineCurrency = (r: PlanLineInput) => r.currency ?? currency;
  const rate = (from: string, to: string): number | null => {
    if (from === to) return 1;
    try {
      return (
        Number(convertMinor('1000000', from, to, fx?.rates)) / 10 ** currencies[to as keyof typeof currencies] / 1000000
      );
    } catch {
      return null;
    }
  };
  const [split, setSplit] = useState<PlanSplit | null>(savedSplit);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const change = (i: number, patch: Partial<PlanLineInput>) =>
    setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  /** A line's new currency: amounts convert at today's rate; without a rate the reserve restarts and the rest are
   * read as typed in the new currency. */
  const inCurrency = (row: PlanLineInput, code: string): Partial<PlanLineInput> => {
    const from = row.currency ?? currency;
    if (from === code) return { currency: code };
    const factor = rate(from, code);
    if (factor === null) {
      return {
        currency: code,
        perBuy: roundIn(Number(row.perBuy) || 0, code),
        minTrade: roundIn(Number(row.minTrade) || 0, code),
        reserve: 0,
      };
    }
    return {
      currency: code,
      perBuy: roundIn((Number(row.perBuy) || 0) * factor, code),
      minTrade: roundIn((Number(row.minTrade) || 0) * factor, code),
      reserve: roundIn((Number(row.reserve) || 0) * factor, code),
    };
  };
  // With a budget, each buy follows from the line's weight; without one, it's typed in.
  const shares = split
    ? splitBudget(split.amount, split.every, rows, currencies[currency as keyof typeof currencies])
    : null;
  const amounts = rows.map((r, i) =>
    shares ? roundIn(shares[i] * (rate(currency, lineCurrency(r)) ?? 1), lineCurrency(r)) : Number(r.perBuy) || 0,
  );
  // A line with no rate to the plan's currency counts as zero in the total, not one to one.
  const inPlan = (i: number) => amounts[i] * (rate(lineCurrency(rows[i]), currency) ?? 0);
  const total = rows.reduce((s, r, i) => s + inPlan(i) * perMonthOf(r), 0);
  const weights = rows.reduce((s, r) => s + (r.weight ?? 0), 0);
  function startSplit() {
    // Start from what the lines buy now: whole-number weights that add up to 100.
    const monthly = Object.fromEntries(rows.map((r, i) => [i, inPlan(i) * perMonthOf(r)]));
    const mix = currentMix(monthly) as Record<string, number>;
    setRows(rows.map((r, i) => ({ ...r, weight: mix[i] ?? 0 })));
    setSplit({ amount: Math.round(total) || 0, every: 'month' });
  }
  /** The budget's shares become the lines' own amounts; one with no rate keeps what it had. */
  function endSplit() {
    setRows(rows.map((r, i) => (rate(currency, lineCurrency(r)) === null ? r : { ...r, perBuy: amounts[i] })));
    setSplit(null);
  }
  async function save() {
    // Text in a field that isn't a number is never saved as 0: the field is shown and explained instead.
    if (unreadableField(fields.current?.closest('[role="dialog"]'))) return;
    if (split && Math.abs(weights - 100) > 0.01) {
      setError(t('dialog.weightsError', { value: Math.round(weights * 100) / 100 }));
      return;
    }
    // A budget's share can only be put into a line's currency with a rate: without one it would be saved as it is.
    const unrated = split ? rows.find(r => rate(currency, lineCurrency(r)) === null) : undefined;
    if (unrated) {
      setError(t('dialog.noRate', { from: currency, to: lineCurrency(unrated) }));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await saveMonthlyPlan(
        currency,
        rows
          .map((r, i) => ({ ...r, perBuy: amounts[i], weight: split ? (r.weight ?? 0) : undefined }))
          .filter(r => r.name.trim()),
        split,
      );
      onClose(true);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <Dialog title={t('title')} wide onClose={() => onClose(false)} guard>
      <p className="muted">{t('dialog.about', { amount: format(Math.round(total), currency) })}</p>
      {left && (left.more > 0 || left.unvalued > 0) && (
        <p className="hint">
          {left.more > 0 && t('dialog.startedFrom', { top: STARTING, count: left.more })}
          {left.more > 0 && left.unvalued > 0 && ' '}
          {left.unvalued > 0 && t('dialog.startedUnvalued', { count: left.unvalued })}
        </p>
      )}
      <div className="plan-split" ref={fields}>
        {split ? (
          <>
            <label className="plan-field">
              {t('dialog.budget')}
              <span className="plan-input">
                <NumberInput
                  aria-label={t('dialog.budget')}
                  value={split.amount}
                  onValue={amount => setSplit({ ...split, amount: amount || 0 })}
                />
              </span>
            </label>
            <label className="plan-field">
              {t('dialog.per')}
              <SelectField
                label={t('dialog.budgetPer')}
                value={split.every}
                onChange={v => setSplit({ ...split, every: v as PlanEvery })}
                options={EVERY_KEYS.map(value => ({ value, label: t(`per.${value}`) }))}
              />
            </label>
            <span className={`plan-weights${Math.abs(weights - 100) > 0.01 ? ' negative' : ''}`} aria-live="polite">
              {t('dialog.weights', { value: Math.round(weights * 100) / 100 })}
            </span>
            <button type="button" className="text-button" onClick={endSplit}>
              {t('dialog.amountsInstead')}
            </button>
          </>
        ) : (
          <button type="button" className="text-button" onClick={startSplit}>
            {t('dialog.split')}
          </button>
        )}
      </div>
      <div className="plan-lines">
        {rows.map((row, i) => (
          <div className="plan-line" key={row.id ?? i}>
            <div className="plan-line-head">
              <div className="plan-line-name">
                <label className="plan-field">
                  {t('dialog.investment')}
                  {/* Picking one fills in what it buys and where it's held. */}
                  <InvestmentPicker
                    value={row.name}
                    label={t('dialog.investment')}
                    holdings={holdings}
                    portfolios={portfolios}
                    onType={name => change(i, { name })}
                    onPick={choice =>
                      change(i, {
                        name: choice.name,
                        symbol: choice.symbol,
                        symbolCurrency: choice.symbolCurrency,
                        isin: choice.isin,
                        assetClass: choice.assetClass ?? row.assetClass,
                        accountIds: choice.accountIds?.length ? choice.accountIds : row.accountIds,
                        // Bought in the asset's own currency when it has one, its amounts carried over at today's rate.
                        ...(choice.currency && Object.hasOwn(currencies, choice.currency)
                          ? inCurrency(row, choice.currency)
                          : {}),
                      })
                    }
                  />
                </label>
                {row.symbol && (
                  <small className="plan-link">
                    {t('dialog.buys', { symbol: row.symbol })}
                    <button
                      type="button"
                      className="text-button"
                      aria-label={t('dialog.unlink', { symbol: row.symbol })}
                      onClick={() => change(i, { symbol: undefined, symbolCurrency: undefined, isin: undefined })}
                    >
                      <X size={12} />
                    </button>
                  </small>
                )}
              </div>
              <button
                type="button"
                className="icon-btn plan-line-remove"
                aria-label={t('dialog.remove', { name: row.name || t('dialog.lineLower') })}
                onClick={() => setRows(rows.filter((_, n) => n !== i))}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <fieldset className="plan-account-links">
              <legend>{t('dialog.accounts')}</legend>
              {(workspace?.accounts ?? [])
                .filter(account => account.kind === 'Investments' || account.kind === 'Crypto')
                .map(account => (
                  <label key={account.id}>
                    <input
                      type="checkbox"
                      checked={row.accountIds?.includes(account.id) ?? false}
                      onChange={event =>
                        change(i, {
                          accountIds: event.target.checked
                            ? [...(row.accountIds ?? []), account.id]
                            : (row.accountIds ?? []).filter(id => id !== account.id),
                        })
                      }
                    />
                    {account.name}
                  </label>
                ))}
            </fieldset>
            <label className="plan-field">
              {t('dialog.platform')}
              <span className="plan-input">
                <input
                  aria-label={t('dialog.platform')}
                  value={row.group}
                  onChange={e => change(i, { group: e.target.value })}
                />
              </span>
            </label>
            <label className="plan-field">
              {t('dialog.howOften')}
              <SelectField
                label={t('dialog.howOftenLabel', { name: row.name || t('dialog.line') })}
                value={howOften(row)}
                onChange={v => {
                  const [every, count] = v.split(':');
                  // A new spacing keeps the day kind it can: a monthly line its date or week, a weekly one its weekday.
                  const monthly = every === 'month' && row.every === 'month';
                  const weekly =
                    (every === 'week' || every === 'fortnight') && row.every !== 'month' && row.every !== 'day';
                  change(i, {
                    every: every as PlanEvery,
                    interval: count ? Number(count) : undefined,
                    nth: monthly ? row.nth : null,
                    day: monthly || weekly ? row.day : 1,
                  });
                }}
                options={[...new Set([...HOW_OFTEN, howOften(row)])].map(value => ({
                  value,
                  label: howOftenLabel(t, value),
                }))}
              />
            </label>
            {row.every === 'day' ? (
              <span className="plan-spacer" aria-hidden />
            ) : row.every === 'month' ? (
              <>
                <label className="plan-field">
                  {t('dialog.which')}
                  <SelectField
                    label={t('dialog.whichFor', { name: row.name || t('dialog.line') })}
                    value={row.nth === null || row.nth === undefined ? 'date' : String(row.nth)}
                    onChange={v =>
                      change(
                        i,
                        v === 'date' ? { nth: null, day: 1 } : { nth: Number(v), day: row.nth == null ? 1 : row.day },
                      )
                    }
                    options={[
                      { value: 'date', label: t('dialog.aDate') },
                      ...NTH.map(n => ({
                        value: String(n),
                        label: t(`dialog.nthChoice.${n}` as 'dialog.nthChoice.1'),
                      })),
                    ]}
                  />
                </label>
                <label className="plan-field">
                  {t('dialog.on')}
                  <SelectField
                    label={t(row.nth == null ? 'dialog.buysOn' : 'dialog.weekdayFor', {
                      name: row.name || t('dialog.line'),
                    })}
                    value={String(row.day)}
                    onChange={v => change(i, { day: Number(v) })}
                    options={
                      row.nth == null
                        ? Array.from({ length: 28 }, (_, d) => ({
                            value: String(d + 1),
                            label: t('dialog.monthDay', { day: ordinal(t, d + 1) }),
                          })).concat({ value: String(LAST_DAY), label: t('dialog.lastDay') })
                        : weekdayOptions()
                    }
                  />
                </label>
              </>
            ) : (
              <label className="plan-field">
                {t('dialog.on')}
                <SelectField
                  label={t('dialog.buysOn', { name: row.name || t('dialog.line') })}
                  value={String(row.day)}
                  onChange={v => change(i, { day: Number(v) })}
                  options={weekdayOptions()}
                />
              </label>
            )}
            <label className="plan-field">
              {t('dialog.currency')}
              <SelectField
                label={t('dialog.currencyFor', { name: row.name || t('dialog.line') })}
                value={lineCurrency(row)}
                onChange={v => change(i, inCurrency(row, v))}
                options={CURRENCY_CODES.map(code => ({ value: code, label: code }))}
              />
            </label>
            {split ? (
              <label className="plan-field">
                {t('dialog.weight')}
                <span className="plan-input">
                  <NumberInput
                    money={false}
                    aria-label={t('dialog.weightLabel', { name: row.name || t('dialog.line') })}
                    value={row.weight ?? 0}
                    onValue={weight => change(i, { weight: weight || 0 })}
                  />
                </span>
                <small>{t('dialog.eachBuyAmount', { amount: format(amounts[i], lineCurrency(row)) })}</small>
              </label>
            ) : (
              <label className="plan-field">
                {t('dialog.eachBuy')}
                <span className="plan-input">
                  <NumberInput
                    aria-label={t('dialog.eachBuyLabel', { name: row.name || t('dialog.line') })}
                    value={row.perBuy}
                    onValue={perBuy => change(i, { perBuy: perBuy || 0 })}
                  />
                  <span>{lineCurrency(row)}</span>
                </span>
              </label>
            )}
            {/* Few lines need a minimum trade or a reserve: folded away, and open by itself once either is set. */}
            <details className="advanced plan-line-limits" open={row.minTrade || row.reserve ? true : undefined}>
              <summary>
                <span>{t('dialog.limits')}</span>
              </summary>
              <div className="plan-line-limit-fields">
                {(
                  [
                    ['minTrade', t('dialog.minTrade')],
                    ['reserve', t('dialog.reserve')],
                  ] as const
                ).map(([key, label]) => (
                  <label className="plan-field" key={key}>
                    {label}
                    <span className="plan-input">
                      <NumberInput
                        aria-label={t('dialog.fieldLabel', { name: row.name || t('dialog.line'), field: label })}
                        value={row[key]}
                        onValue={amount => change(i, { [key]: amount || 0 })}
                      />
                      <span>{lineCurrency(row)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </details>
          </div>
        ))}
      </div>
      <button className="text-button" onClick={() => setRows([...rows, blank()])}>
        <Plus size={14} /> {t('dialog.addLine')}
      </button>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <div className="form-actions">
        <Button variant="secondary" onClick={() => onClose(false)}>
          {t('dialog.cancel')}
        </Button>
        <Button variant="primary" disabled={saving} onClick={() => void save()}>
          {saving ? t('dialog.saving') : t('dialog.save')}
        </Button>
      </div>
    </Dialog>
  );
}

function blank(): PlanLineInput {
  return { name: '', group: '', assetClass: null, every: 'month', day: 1, perBuy: 0, minTrade: 0, reserve: 0 };
}
