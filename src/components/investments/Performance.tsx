// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Investment performance against a benchmark. Accounts without known deposits are named and left out, since a
// deposit is never a gain.
import '../../i18n/text/performance';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { alignTo, rebased } from '../../../shared/investments/returns.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { type BenchmarkResult, getBenchmark, getReturns, peek, type ReturnsResult } from '../../lib/api';
import { BENCHMARKS, parseBenchmark } from '../../lib/benchmarks';
import { currencyOptions } from '../../lib/currencies';
import { shortDate } from '../../lib/model';
import { formatNumber, formatPercent, toneOf } from '../../lib/numbers.mjs';
import { useLeftOut } from '../../lib/returnsText';
import { LinesChart } from '../charts/LinesChart';
import { Button } from '../ui/primitives/button';
import { SelectField } from '../ui/SelectField';
import { Card, InfoTip, ReadFailed } from '../ui/ui';

const signed = (n: number) => formatPercent(n, 1, { sign: true });

const ACCOUNT_COLORS = ['var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-2)'];

export function Performance({ accountId }: { accountId?: string }) {
  const { t } = useTranslation('performance');
  const leftOut = useLeftOut();
  const { period, workspace, revision } = useData();
  const { currency, benchmark, setBenchmark } = usePreferences();
  const query = { from: period.start, to: period.end, accountId, currency };
  const { data, failed, retry } = useRead(
    () => getReturns(query),
    [period.start, period.end, accountId, currency],
    () => peek<ReturnsResult>('returns', query) ?? null,
    [revision],
  );
  const [compare, setCompare] = useState<BenchmarkResult | null>(null);
  // Accounts drawn as their own lines: chosen per session, fetched one by one as they are switched on.
  const [shown, setShown] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, ReturnsResult>>({});
  const asked = useRef(new Set<string>());
  // Another ticker: typed here, then saved as the comparison.
  const [custom, setCustom] = useState<{ symbol: string; currency: string } | null>(null);
  const chosen = parseBenchmark(benchmark);

  const ready = data?.status === 'ready';
  // Candidates: the accounts the combined figure includes, matched by name to the workspace for their ids.
  const candidates =
    !accountId && ready && data.included.length > 1
      ? (workspace?.accounts ?? []).filter(
          a => (a.kind === 'Investments' || a.kind === 'Crypto') && a.source && data.included.includes(a.name),
        )
      : [];
  const [from, to] = [data?.from, data?.to];
  // Each answer belongs to its dates, currency and state of the data: none is ever drawn for another.
  const answerKey = useCallback(
    (id: string) => [id, from, to, currency, revision].join(),
    [from, to, currency, revision],
  );
  const answerFor = (id: string) => answers[answerKey(id)];
  useEffect(() => {
    if (!ready || !from || !to) return;
    for (const id of shown) {
      const key = answerKey(id);
      if (answers[key] || asked.current.has(key)) continue;
      asked.current.add(key);
      getReturns({ from, to, accountId: id, currency }).then(
        result => setAnswers(prev => ({ ...prev, [key]: result })),
        // Asked again when it is switched on again.
        () => asked.current.delete(key),
      );
    }
  }, [shown, ready, from, to, currency, answers, answerKey]);
  // Returns are in each account's own currency; when they share one, the benchmark is converted into it at each
  // day's rate so both sides count exchange-rate moves alike. Mixed currencies keep the benchmark in its own.
  const accountCurrencies = ready
    ? [...new Set((workspace?.accounts ?? []).filter(a => data.included.includes(a.name)).map(a => a.currency))]
    : [];
  const reporting = accountCurrencies.length === 1 ? accountCurrencies[0] : undefined;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    let timer = 0;
    let tries = 0;
    const load = () =>
      getBenchmark({ symbol: chosen.symbol, currency: chosen.currency, reporting, from: data.from, to: data.to })
        .then(result => {
          if (!live) return;
          setCompare(result);
          // First use: prices arrive in the background, so look again shortly.
          if (result.status === 'loading' && tries++ < 8) timer = window.setTimeout(() => void load(), 1500);
        })
        .catch(() => live && setCompare(null));
    setCompare(null);
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `chosen` is read from `benchmark`
  }, [ready, data?.from, data?.to, benchmark, reporting]);

  if (!data) {
    return failed ? (
      <Card title={t('title')}>
        <ReadFailed what={t('readWhat')} onRetry={retry} />
      </Card>
    ) : null;
  }
  const notes = leftOut(data.excluded);
  if (data.status !== 'ready') {
    return (
      <Card title={t('title')} subtitle={t('needs')}>
        <p className="muted">{t('notEnough', { notes: notes.join('. ') })}</p>
      </Card>
    );
  }
  const series = data.series ?? [];
  const index = compare?.status === 'ready' ? rebased(compare.rows) : null;
  const name = BENCHMARKS.find(b => b.value === benchmark)?.label ?? chosen.symbol;
  const options = [
    ...BENCHMARKS,
    ...(BENCHMARKS.some(b => b.value === benchmark) ? [] : [{ value: benchmark, label: t('custom', chosen) }]),
    { value: 'other', label: t('another') },
  ];
  const gap = index ? (data.time ?? 0) - index.percent : null;
  const verdict =
    gap === null
      ? null
      : Math.abs(gap) < 0.05
        ? t('level', { name })
        : t(gap > 0 ? 'ahead' : 'behind', { name, points: formatNumber(Math.abs(gap)) });
  const dates = series.map(p => p.date);
  return (
    <Card
      title={t('title')}
      // Which currency the lines are in: true of every figure here, so it waits behind the info icon.
      notes={[
        compare?.currency && compare.currency !== chosen.currency
          ? t('converted', { name, from: chosen.currency, to: compare.currency })
          : t('ownCurrency', { name, currency: chosen.currency }),
      ]}
      subtitle={[
        t('period', { from: shortDate(data.from), to: shortDate(data.to) }),
        ...(data.included.length > 1 ? [t('accounts', { count: data.included.length })] : []),
      ].join(', ')}
      action={
        <span className="performance-picker">
          <SelectField
            label={t('compare')}
            value={custom ? 'other' : benchmark}
            onChange={value =>
              value === 'other'
                ? setCustom({ symbol: '', currency: chosen.currency })
                : (setCustom(null), setBenchmark(value))
            }
            options={options}
          />
        </span>
      }
    >
      <div className="performance">
        <div>
          <small>
            {t('investments')} <InfoTip label={t('timeWeighted')}>{t('timeWeightedInfo')}</InfoTip>
          </small>
          <strong className={`num ${toneOf(data.time, 0.05) ?? ''}`}>{signed(data.time ?? 0)}</strong>
        </div>
        {data.money != null && (
          <div>
            <small>
              {t('money')} <InfoTip label={t('moneyWeighted')}>{t('moneyWeightedInfo')}</InfoTip>
            </small>
            {/* Both returns are gains or losses: the same colour rule, so one figure never looks better than the other. */}
            <strong className={`num ${toneOf(data.money, 0.05) ?? ''}`}>{signed(data.money)}</strong>
          </div>
        )}
        {index && (
          <div>
            <small>{name}</small>
            <strong className="num">{signed(index.percent)}</strong>
          </div>
        )}
      </div>
      {custom && (
        <form
          className="benchmark-form"
          onSubmit={e => {
            e.preventDefault();
            const symbol = custom.symbol.trim().toUpperCase();
            setBenchmark(`${symbol}:${custom.currency}`);
            setCustom(null);
          }}
        >
          <label>
            <span>{t('ticker')}</span>
            <input
              value={custom.symbol}
              onChange={e => setCustom({ ...custom, symbol: e.target.value })}
              placeholder={t('tickerPlaceholder')}
              autoFocus
              spellCheck={false}
              // Upper or lower case; anything else no exchange has in a ticker.
              pattern="\s*[A-Za-z0-9^][A-Za-z0-9.\-=^]{0,19}\s*"
              title={t('tickerTitle')}
            />
          </label>
          <div className="benchmark-field">
            <span aria-hidden="true">{t('tradesIn')}</span>
            <SelectField
              label={t('tradesIn')}
              value={custom.currency}
              onChange={currency => setCustom({ ...custom, currency })}
              options={currencyOptions()}
            />
          </div>
          <Button variant="primary" type="submit" disabled={!custom.symbol.trim()}>
            {t('compareButton')}
          </Button>
          <Button variant="ghost" type="button" onClick={() => setCustom(null)}>
            {t('cancel')}
          </Button>
        </form>
      )}
      {verdict && <p className="performance-verdict">{verdict}</p>}
      {candidates.length > 1 && (
        <div className="performance-accounts" role="group" aria-label={t('onChart')}>
          <span className="muted">{t('alsoDraw')}</span>
          {candidates.map((account, i) => {
            const on = shown.includes(account.id);
            return (
              <button
                key={account.id}
                className={`chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() => setShown(list => (on ? list.filter(id => id !== account.id) : [...list, account.id]))}
              >
                <i style={{ background: ACCOUNT_COLORS[i % ACCOUNT_COLORS.length] }} aria-hidden="true" />
                {account.name}
              </button>
            );
          })}
        </div>
      )}
      {compare?.status === 'loading' && <p className="form-hint">{t('loading', { name })}</p>}
      {compare?.status === 'missing' && <p className="form-hint">{t('missing', { name })}</p>}
      {compare?.status === 'off' && <p className="form-hint">{t('off')}</p>}
      <LinesChart
        floor={null}
        labels={dates.map(shortDate)}
        dates={dates}
        format={v => signed(v - 100)}
        series={[
          { key: 'you', label: t('investments'), color: 'var(--data)', values: series.map(p => p.value) },
          ...(index
            ? [
                {
                  key: 'index',
                  label: name,
                  color: 'var(--chart-3)',
                  values: alignTo(dates, index.series).map((p: { value: number | null }) => p.value),
                },
              ]
            : []),
          ...candidates
            .map((account, i) => ({ account, i }))
            .filter(({ account }) => shown.includes(account.id) && answerFor(account.id)?.status === 'ready')
            .map(({ account, i }) => ({
              key: `account:${account.id}`,
              label: account.name,
              color: ACCOUNT_COLORS[i % ACCOUNT_COLORS.length],
              dashed: true,
              values: alignTo(dates, answerFor(account.id).series ?? []).map((p: { value: number | null }) => p.value),
            })),
        ]}
      />
      {candidates.some(account => shown.includes(account.id) && answerFor(account.id)?.status === 'unknown') && (
        <p className="form-hint">
          {t('notDrawn', {
            names: candidates
              .filter(account => shown.includes(account.id) && answerFor(account.id)?.status === 'unknown')
              .map(account => account.name)
              .join(', '),
          })}
        </p>
      )}
      {notes.length > 0 && <p className="form-hint">{t('leftOut', { notes: notes.join('; ') })}</p>}
    </Card>
  );
}
