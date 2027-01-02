// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The exchange rates behind every converted total (source, age, value per unit) and a converter at the same rates.
import '../../i18n/text/settings';

import { ArrowLeftRight, ChevronDown } from 'lucide-react';
import { Fragment, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { usePreferences } from '../../app/preferences';
import { useModel } from '../../app/useModel';
import { useNearView } from '../../app/useNearView';
import { useRead } from '../../app/useRead';
import { usePhone } from '../../app/useWide';
import { getRateSeries, peek } from '../../lib/api';
import { currencyName, currencyOptions } from '../../lib/currencies';
import { shortDate } from '../../lib/model';
import { amountText } from '../../lib/numbers.mjs';
import { LinesChart } from '../charts/LinesChart';
import { Sparkline } from '../charts/Sparkline';
import { LoadState } from '../ui/LoadState';
import { SelectField } from '../ui/SelectField';
import { Segmented } from '../ui/ui';

// Shown first among the currencies no account uses: the ones most often asked about. The rest follow by code.
const COMMON = ['USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD'];

/** One unit of `code` in `target`, from rates quoted per euro; null when either is missing. */
export function unitRate(rates: Record<string, string>, code: string, target: string) {
  const from = Number(rates[code]);
  const to = Number(rates[target]);
  return from > 0 && to > 0 ? to / from : null;
}

/** Asks for the rates again, beside what says they couldn't be read. */
function RetryRates() {
  const { t } = useTranslation();
  const { refreshFX } = usePreferences();
  return (
    <>
      {' '}
      <button type="button" className="text-button" onClick={() => void refreshFX()}>
        {t('errors.tryAgain')}
      </button>
    </>
  );
}

export function ExchangeRates() {
  const { t } = useTranslation('settings');
  const { fx, fxError, currency } = usePreferences();
  const model = useModel();
  const phone = usePhone();
  // On a phone, the currency whose other way round and accounts are open under its row.
  const [open, setOpen] = useState('');
  const number = (n: number) => n.toLocaleString(appLocale(), { maximumSignificantDigits: 6 });
  // Every currency an account uses, with the accounts, most used first.
  const used = new Map<string, string[]>();
  for (const account of model.allAccounts) {
    used.set(account.currency, [...(used.get(account.currency) ?? []), account.name]);
  }
  const rows = [...used.entries()]
    .filter(([code]) => code !== currency)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  // Every other currency the rates cover, for looking one up; the common ones first.
  const others = Object.keys(fx?.rates ?? {})
    .filter(code => code !== currency && !used.has(code))
    .sort((a, b) => {
      const [i, j] = [COMMON.indexOf(a), COMMON.indexOf(b)];
      return (i < 0 ? COMMON.length : i) - (j < 0 ? COMMON.length : j) || a.localeCompare(b);
    });
  const row = (code: string, accounts: string[]) => {
    const one = fx ? unitRate(fx.rates, code, currency) : null;
    const more = phone && (one !== null || accounts.length > 0);
    const line = (
      <tr>
        <td>
          {more ? (
            <button
              type="button"
              className="rates-open"
              aria-expanded={open === code}
              onClick={() => setOpen(open === code ? '' : code)}
            >
              <strong>
                {code} <ChevronDown size={14} aria-hidden />
              </strong>
              <small className="muted">{currencyName(code)}</small>
            </button>
          ) : (
            <>
              <strong>{code}</strong> <small className="muted">{currencyName(code)}</small>
            </>
          )}
        </td>
        <td className="num right">{one === null ? t('rates.missing') : `${number(one)} ${currency}`}</td>
        <td className="rates-year">{one !== null && <YearLine code={code} currency={currency} />}</td>
        <td className="num right hide-sm">{one === null ? '—' : `${number(1 / one)} ${code}`}</td>
        <td className="hide-sm muted">{accounts.join(', ')}</td>
      </tr>
    );
    return (
      <Fragment key={code}>
        {line}
        {more && open === code && (
          <tr className="rates-more">
            <td colSpan={3}>
              <dl>
                {one !== null && (
                  <div>
                    <dt>{t('rates.perReporting', { currency })}</dt>
                    <dd className="num">{`${number(1 / one)} ${code}`}</dd>
                  </div>
                )}
                {accounts.length > 0 && (
                  <div>
                    <dt>{t('rates.accounts')}</dt>
                    <dd>{accounts.join(', ')}</dd>
                  </div>
                )}
              </dl>
            </td>
          </tr>
        )}
      </Fragment>
    );
  };
  return (
    <section className="card settings-card">
      <h2>{t('rates.title')}</h2>
      <p className="settings-intro">
        {fx
          ? t(fx.stale ? 'rates.stale' : 'rates.source', { provider: fx.provider, date: shortDate(fx.date), currency })
          : fxError || t('rates.none')}
        {!fx && fxError && <RetryRates />}
      </p>
      {fx && !rows.length && <p className="muted">{t('rates.oneCurrency', { currency })}</p>}
      {fx && (rows.length > 0 || others.length > 0) && (
        <div className="table-wrap">
          <table className="rates-table">
            <thead>
              <tr>
                <th>{t('rates.currency')}</th>
                <th className="right">{t('rates.inReporting', { currency })}</th>
                <th>{t('rates.pastYear')}</th>
                <th className="right hide-sm">{t('rates.perReporting', { currency })}</th>
                <th className="hide-sm">{t('rates.accounts')}</th>
              </tr>
            </thead>
            <tbody>{rows.map(([code, accounts]) => row(code, accounts))}</tbody>
            {others.length > 0 && (
              <tbody>
                <tr className="rates-group">
                  <th scope="rowgroup" colSpan={5}>
                    {t('rates.others')}
                  </th>
                </tr>
                {others.map(code => row(code, []))}
              </tbody>
            )}
          </table>
        </div>
      )}
      <p className="form-hint">{t('rates.note')}</p>
    </section>
  );
}

/** One unit of `code` in `currency` over the past year, as a small line with the year's change beside it. */
function YearLine({ code, currency }: { code: string; currency: string }) {
  const element = useRef<HTMLSpanElement>(null);
  const visible = useNearView(element);
  return (
    <span ref={element} className="rates-history">
      {visible && <YearHistory code={code} currency={currency} />}
    </span>
  );
}

function YearHistory({ code, currency }: { code: string; currency: string }) {
  const { t } = useTranslation('settings');
  const read = useRead(
    () => getRateSeries({ from: code, to: currency, months: 12 }).then(result => result.points),
    [code, currency],
    () =>
      peek<{ points: { date: string; rate: number }[] }>('fx/series', { from: code, to: currency, months: 12 })
        ?.points ?? null,
  );
  const points = read.data;
  if (read.failed || (points && points.length < 2)) return <small className="muted">{t('rates.noHistory')}</small>;
  if (!points) return null;
  const first = points[0]!.rate;
  const last = points.at(-1)!.rate;
  const change = first > 0 ? ((last - first) / first) * 100 : null;
  const changeText =
    change === null
      ? ''
      : `${change >= 0 ? '+' : '−'}${Math.abs(change).toLocaleString(appLocale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;
  return (
    <span className="rates-line">
      <Sparkline
        values={points.map(p => p.rate)}
        fit
        color="var(--data)"
        label={t('rates.yearLine', { code, currency, change: changeText })}
      />
      {/* A currency rising or falling is neither good nor bad here: the change stays in plain ink. */}
      <small className="num">{changeText}</small>
    </span>
  );
}

/** The currency converter as a card of its own, starting from the most used currency other than the reporting one. */
export function CurrencyConverter() {
  const { t } = useTranslation('settings');
  const { fx, fxError, currency } = usePreferences();
  const model = useModel();
  const counts = new Map<string, number>();
  for (const account of model.allAccounts) {
    if (account.currency !== currency) counts.set(account.currency, (counts.get(account.currency) ?? 0) + 1);
  }
  const start =
    [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ??
    (currency === 'USD' ? 'EUR' : 'USD');
  return (
    <section className="card settings-card">
      {fx ? (
        <Converter rates={fx.rates} date={fx.date} start={start} />
      ) : (
        <p className="muted">
          {fxError || t('rates.none')}
          {fxError && <RetryRates />}
        </p>
      )}
    </section>
  );
}

/** Converts at the daily reference rates: only a guide to what a bank would give. */
function Converter({ rates, date, start }: { rates: Record<string, string>; date: string; start: string }) {
  const { t } = useTranslation('settings');
  const { currency } = usePreferences();
  const [amount, setAmount] = useState('100');
  const [from, setFrom] = useState(start);
  const [to, setTo] = useState(currency);
  const number = (n: number, digits = 2) =>
    n.toLocaleString(appLocale(), { maximumFractionDigits: digits, minimumFractionDigits: digits });
  // An emptied field is no amount yet, where Number('') would be zero.
  const typed = amountText(amount);
  const value = typed ? Number(typed) : NaN;
  const rate = unitRate(rates, from, to);
  return (
    <div className="converter">
      <h3>{t('rates.convert')}</h3>
      <div className="converter-row">
        <label className="plan-field">
          {t('rates.amount')}
          <span className="plan-input">
            <input
              inputMode="decimal"
              aria-label={t('rates.amount')}
              value={amount}
              onChange={event => setAmount(event.target.value)}
            />
          </span>
        </label>
        <SelectField label={t('rates.from')} value={from} onChange={setFrom} options={currencyOptions()} />
        <button
          type="button"
          className="icon-btn"
          aria-label={t('rates.swap')}
          title={t('rates.swap')}
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
        >
          <ArrowLeftRight size={16} />
        </button>
        <SelectField label={t('rates.to')} value={to} onChange={setTo} options={currencyOptions()} />
      </div>
      <p className="converter-result" role="status">
        {rate === null ? (
          t('rates.noRate', { from, to })
        ) : Number.isFinite(value) ? (
          t('rates.result', { amount: number(value), from, result: number(value * rate), to })
        ) : (
          <>
            — <small className="muted">{t('rates.enterAmount')}</small>
          </>
        )}
      </p>
      {rate !== null && (
        <p className="form-hint">
          {t('rates.convertNote', { from, rate: number(rate, 6), to, date: shortDate(date) })}
        </p>
      )}
      {rate !== null && from !== to && <RateHistory from={from} to={to} />}
    </div>
  );
}

const SPANS = [3, 12, 60] as const;
/** What one unit of a currency was worth in another over the last months, at the daily reference rates. */
function RateHistory({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation();
  const [months, setMonths] = useState<(typeof SPANS)[number]>(12);
  const read = useRead(
    () => getRateSeries({ from, to, months }).then(result => result.points),
    [from, to, months],
    () => peek<{ points: { date: string; rate: number }[] }>('fx/series', { from, to, months })?.points ?? null,
  );
  const points = read.data;
  // An empty range asks the others: with none at all there is no history, and ranges to choose would only promise one.
  // (A long range can be empty while a shorter one has rates, so every one is asked.)
  const empty = points !== null && points.length < 2;
  const others = useRead(
    () =>
      empty
        ? Promise.all(
            SPANS.filter(span => span !== months).map(span =>
              getRateSeries({ from, to, months: span }).then(result => result.points.length),
            ),
          )
        : Promise.resolve(null),
    [from, to, months, empty],
    () => null,
  );
  const noHistory = empty && others.data !== null && others.data.every(count => count < 2);
  const title = t('rates.history', { from, to });
  // Enough figures to tell the days apart, whatever the size of the rate: two decimals from a hundred up, four
  // from one up, and below one four figures that say something (0.0006052).
  const size = points?.[0]?.rate ?? 1;
  const rateText = (n: number) =>
    size < 1
      ? n.toLocaleString(appLocale(), { minimumSignificantDigits: 4, maximumSignificantDigits: 4 })
      : n.toLocaleString(appLocale(), {
          maximumFractionDigits: size >= 100 ? 2 : 4,
          minimumFractionDigits: size >= 100 ? 2 : 4,
        });
  return (
    <section className="rate-history" aria-label={title}>
      <header>
        <h4>{title}</h4>
        {!noHistory && (
          <Segmented
            label={t('rates.span')}
            value={String(months)}
            onChange={value => setMonths(Number(value) as (typeof SPANS)[number])}
            options={SPANS.map(value => ({ value: String(value), label: t(`rates.spans.${value}`) }))}
          />
        )}
      </header>
      {read.failed && points === null ? (
        <LoadState label={title} error={tc('errors.failed')} retry={read.retry} />
      ) : points === null ? (
        // Not a second live region: the converted amount above is the one that speaks.
        <p className="muted">{t('rates.historyLoading')}</p>
      ) : points.length < 2 ? (
        <p className="muted">
          {noHistory
            ? t('rates.historyNone')
            : months === SPANS[SPANS.length - 1]
              ? t('rates.historyNoneFar')
              : t('rates.historyNoneInSpan')}
        </p>
      ) : (
        <LinesChart
          label={title}
          series={[{ key: 'rate', label: title, color: 'var(--accent)', values: points.map(p => p.rate) }]}
          dates={points.map(p => p.date)}
          labels={points.map(p => shortDate(p.date))}
          format={rateText}
          floor={null}
          area
        />
      )}
    </section>
  );
}
