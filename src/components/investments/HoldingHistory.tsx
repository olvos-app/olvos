// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// One holding's value over time: quantity held each day (from statements) times the saved close, per account,
// summed in the reporting currency. Shown only when a source can prove some of it.
import '../../i18n/text/holding';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { addDays, localDate } from '../../../shared/core/period.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { api, getLots, type LotLedger } from '../../lib/api';
import { investedCost } from '../../lib/investedCost.mjs';
import { factsText } from '../../lib/listText';
import { ownedIn, shortDate } from '../../lib/model';
import { plainDecimal } from '../../lib/numbers.mjs';
import type { Account } from '../../types';
import { LinesChart } from '../charts/LinesChart';

type Result = {
  accountId?: string;
  status: string;
  reason: string;
  currency?: string;
  series: { date: string; value: string | null; quantity?: string | null }[];
  anchored?: { date: string; coveredFrom: string | null };
  /** Each charted day's rates, when the server keeps past rates. */
  fx?: Record<string, Record<string, string>>;
  /** The request itself failed: a retry may bring it, unlike a source with no history. */
  failed?: boolean;
  /** No period would draw a line either: nothing is saved to rebuild one from. */
  everyRange?: boolean;
  /** Every period ends on the one value known, today's (a fund kept by hand with one price). */
  oneDay?: boolean;
};

/** Days back from today each chart range reads. The server reads at most five years, so Max is five years too. */
const RANGE_DAYS: Record<string, number> = { '1m': 31, '6m': 183, '1y': 365, '5y': 5 * 365, max: 5 * 365 };

/**
 * `range`: the price card's own range, when this stands in for its chart; without one (the History tab), the period
 * chosen for the page.
 */
export function HoldingHistory({
  symbol,
  accounts,
  range,
  onDrawn,
}: {
  symbol: string;
  accounts: Account[];
  range?: string;
  /** Told whether a line is drawn, and whether another range could draw one (only when a source has a history). */
  onDrawn?: (state: { drawn: boolean; ranged: boolean }) => void;
}) {
  const { t } = useTranslation('holding');
  const { t: tc } = useTranslation('common');
  const { period, revision } = useData();
  const { format, units, value: convert, currency } = usePreferences();
  const [results, setResults] = useState<Result[] | null>(null);
  const [ledgers, setLedgers] = useState<Record<string, LotLedger | null>>({});
  const [attempt, setAttempt] = useState(0);
  const sources = accounts.filter(
    account => account.source?.connectionId && !account.source.connectionId.startsWith('demo:'),
  );
  const key = sources.map(account => account.id).join('|');
  useEffect(() => {
    let live = true;
    setResults(null);
    // No source to read a history from (kept by hand, or the sample): nothing to wait for, and it says so.
    if (!sources.length) {
      setResults([]);
      return;
    }
    const days = range ? RANGE_DAYS[range] : undefined;
    const from = days ? addDays(localDate(), -days) : period.start || addDays(localDate(), -365);
    const to = days ? localDate() : period.end || localDate();
    Promise.all(
      sources.map(account =>
        api<Result>('investment-history/derived', { accountId: account.id, from, to, symbol, reporting: currency })
          .then(result => ({ ...result, accountId: account.id }))
          .catch((): Result => ({ status: 'unknown', reason: '', series: [], accountId: account.id, failed: true })),
      ),
    ).then(all => {
      if (live) setResults(all);
    });
    // The lot ledger gives the cost of what was held on each day (the invested line); unknown ledgers draw nothing.
    for (const account of sources) {
      getLots(account.id, symbol)
        .then(ledger => live && setLedgers(prev => ({ ...prev, [account.id]: ledger })))
        .catch(() => live && setLedgers(prev => ({ ...prev, [account.id]: null })));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names the sources
  }, [key, symbol, period.start, period.end, range, revision, attempt, currency]);
  const proven = (results ?? []).filter(result => result.series.some(point => point.value !== null));
  const drawn = proven.length > 0;
  // Another range could draw a line unless every source said none would (a failed read may still bring one). Told only
  // once an answer settles, so the range picker doesn't show and go while a read is on its way.
  // The server judges that on all of a holding's history: one value in the period asked for doesn't mean other periods
  // have none. Only when every source says each period ends on today's one value do the ranges wait for a second.
  const ranged = results
    ? results.length > 0 &&
      !results.every(result => result.everyRange) &&
      !results.every(result => result.everyRange || result.oneDay)
    : null;
  useEffect(() => {
    if (ranged !== null) onDrawn?.({ drawn, ranged });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- told when the answer changes, not when the listener does
  }, [drawn, ranged]);
  if (!results) return null;
  // Accounts that hold it but have no value history here: named, so what is drawn isn't taken for all of it.
  const omitted = results.filter(result => !proven.includes(result));
  const nameOf = (result: Result) => sources.find(a => a.id === result.accountId)?.name ?? '';
  // Those that couldn't be read (a retry may bring them) apart from those with no history (it won't), and accounts
  // with no source to read history from at all.
  const failedNames = omitted
    .filter(result => result.failed)
    .map(nameOf)
    .filter(Boolean);
  const noneNames = [
    ...omitted.filter(result => !result.failed).map(nameOf),
    ...accounts.filter(account => !sources.includes(account)).map(account => account.name),
  ].filter(Boolean);
  const failed = failedNames.length > 0;
  const retry = failed && (
    <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>
      {tc('errors.tryAgain')}
    </button>
  );
  if (!proven.length) {
    // One account: the plain reason. Several: each reason with the accounts it applies to, so a read that failed is
    // never hidden behind "no history".
    const several = noneNames.length + failedNames.length > 1;
    return (
      <section className="holding-history">
        <h3>{t('valueOverTime')}</h3>
        {(noneNames.length > 0 || !failed) && (
          <p className="muted">
            {several && noneNames.length
              ? t('historyNoneNamed', { count: noneNames.length, names: noneNames.join(', ') })
              : t('historyNone')}
          </p>
        )}
        {failed && (
          <p className="muted">
            {several
              ? t('historyFailedNamed', { count: failedNames.length, names: failedNames.join(', ') })
              : t('historyFailed')}{' '}
            {retry}
          </p>
        )}
      </section>
    );
  }
  let todayRates = false;
  // A currency no day has a rate for (one the server keeps no history of) is converted at today's rate, said so.
  const datedFor = (result: Result, code: string) => Object.values(result.fx ?? {}).some(day => code in day);
  const atRate = (amount: string, code: string, result: Result, date: string) => {
    if (code === currency || Number(amount) === 0) return convert(amount, code);
    if (!result.fx || !datedFor(result, code) || !datedFor(result, currency)) {
      todayRates = true;
      return convert(amount, code);
    }
    const dated = result.fx[date];
    return dated ? convert(amount, code, dated, true) : null;
  };
  // Sum across sources on days every proven source knows; a day one of them cannot value stays a gap.
  const dates = [...new Set(proven.flatMap(result => result.series.map(point => point.date)))].sort();
  const all = dates.map(date => {
    let sum = 0;
    for (const result of proven) {
      const point = result.series.find(p => p.date === date);
      const account = sources.find(a => a.id === result.accountId);
      const code = result.currency;
      if (!code) return { date, value: null };
      // Your share of a jointly held account, like the holding's row.
      const mine = point?.value == null ? null : account ? ownedIn(account, point.value, code) : point.value;
      const converted = mine === null ? null : atRate(mine, code, result, date);
      if (converted === null) return { date, value: null };
      sum += converted;
    }
    return { date, value: sum };
  });
  // The line starts on the first day something was held: the days before it are not a value of nothing.
  const start = all.findIndex(point => isHeld(point.value));
  const points = start > 0 ? all.slice(start) : all;
  const usable = points.filter(point => point.value !== null);
  // Invested on a day: what the lots held then cost, summed over the accounts and converted like the value.
  const investedOn = (date: string) => {
    let sum = 0;
    let any = false;
    for (const result of proven) {
      const ledger = result.accountId ? ledgers[result.accountId] : null;
      const holding = ledger?.holdings.find(h => h.symbol === symbol);
      const cost = ledger && investedCost(holding, symbol, ledger.method, date);
      // One source that can't say leaves the invested line out: a cost of only some of it isn't comparable.
      if (!ledger || cost === null) return null;
      const account = sources.find(a => a.id === result.accountId);
      const total = plainDecimal(cost, 2);
      const converted = atRate(
        account ? ownedIn(account, total, ledger.currency) : total,
        ledger.currency,
        result,
        date,
      );
      if (converted === null) return null;
      sum += converted;
      any = true;
    }
    return any ? Math.max(0, sum) : null;
  };
  const invested = points.map(p => (p.value === null ? null : investedOn(p.date)));
  const anchored = proven.find(result => result.anchored)?.anchored;
  // The quantity held is one account's: said only when that account is all of it.
  const quantity =
    proven.length === 1 && !omitted.length && !noneNames.length
      ? [...proven[0].series].reverse().find(point => point.quantity)?.quantity
      : null;
  return (
    <section className="holding-history">
      <h3>
        {t('valueOverTime')}
        <small className="muted">
          {', '}
          {factsText([
            t('historyFrom'),
            quantity && t('heldNow', { quantity: units(quantity) }),
            anchored && t('anchoredOn', { date: shortDate(anchored.date) }),
            todayRates && t('atTodayRates'),
            range === 'max' && t('maxIsFiveYears'),
          ])}
        </small>
      </h3>
      {noneNames.length > 0 && (
        <p className="muted holding-history-left-out">
          {t('historyLeftOut', { count: noneNames.length, names: noneNames.join(', ') })}
        </p>
      )}
      {failed && (
        <p className="muted holding-history-left-out">
          {t('historyLeftOutFailed', { count: failedNames.length, names: failedNames.join(', ') })} {retry}
        </p>
      )}
      {usable.length < 2 ? (
        // One day known (gaps around it aside): a sentence, not a line drawn from a single point across the range.
        <p className="muted">
          {usable[0]?.value == null
            ? t('historyNone')
            : t('onePoint', { value: format(usable[0].value), date: shortDate(usable[0].date) })}
        </p>
      ) : (
        <LinesChart
          floor={0}
          dates={points.map(p => p.date)}
          labels={points.map(p => shortDate(p.date))}
          format={n => format(n)}
          series={[
            { key: 'value', label: t('value'), color: 'var(--data)', values: points.map(p => p.value) },
            ...(invested.some(v => v !== null)
              ? [{ key: 'invested', label: t('invested'), color: 'var(--chart-3)', dashed: true, values: invested }]
              : []),
          ]}
        />
      )}
    </section>
  );
}

/** Something held that day: a value known and not nothing. */
function isHeld(value: string | number | null | undefined) {
  return value != null && Number(value) !== 0;
}
