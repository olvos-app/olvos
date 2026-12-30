// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The retirement plan replayed from each past starting year with what markets really did, one bar per start.
// The data is a public record the server reads once and keeps.
import '../../i18n/text/planning';

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { realRate } from '../../../shared/planning/planning.mjs';
import { pastSequences } from '../../../shared/planning/retirement.mjs';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getPastMarkets, type PastMarkets as Past } from '../../lib/api';
import { formatPercent } from '../../lib/numbers.mjs';
import { DEMO } from '../../lib/server';
import { Held } from '../ui/Held';
import { Card, ReadFailed, Segmented } from '../ui/ui';

/** The share in stocks, the rest in bonds, rebalanced each year. */
const MIXES = ['100', '80', '60', '40'] as const;
type Mix = (typeof MIXES)[number];

/** Ordinary years, for the size of the card while the real ones are read. */
const STAND_IN = Array.from({ length: 98 }, (_, i) => ({ year: 1928 + i, stocks: 0.07, bonds: 0.02 }));

/** How far apart the plan's chance and the share of past starts that lasted are before the two models are explained. */
const APART = 0.2;

/** `chance` is the share of random scenarios that last (0 to 1), shown above this card; null while it isn't shown. */
export function PastMarkets({
  input,
  chance,
  reading = false,
}: {
  input: Parameters<typeof pastSequences>[0];
  chance: number | null;
  /** The plan's own numbers are still being read: `input` holds stand-ins, so only the card's size is drawn. */
  reading?: boolean;
}) {
  const { t } = useTranslation('planning');
  const { format: shown, hidden } = usePreferences();
  const read = useRead<Past>(() => getPastMarkets(), []);
  const [mix, setMix] = useState<Mix>('80');
  const [chosen, setChosen] = useState<number | null>(null);
  const key = JSON.stringify(input);
  const held = !read.data || (reading && read.data.available);
  const format: typeof shown = (...args) => (held ? shown(...args).replace(/\p{Nd}/gu, '0') : shown(...args));
  const years = !read.data ? STAND_IN : read.data.available ? read.data.years : null;
  const result = useMemo(
    () => (years ? pastSequences(input, years, { stockShare: Number(mix) / 100 }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds the input
    [key, years, mix],
  );
  const body = (() => {
    if (!read.data && read.failed) return <ReadFailed what={t('past.readWhat')} onRetry={read.retry} />;
    if (read.data && !read.data.available) {
      return (
        <p className="muted">{t(DEMO ? 'past.demo' : read.data.reason === 'off' ? 'past.off' : 'past.unavailable')}</p>
      );
    }
    if (!result || !result.total) return <p className="muted">{t('past.tooLong')}</p>;
    const share = result.lasted / result.total;
    const { starts, worst } = result;
    // One plain scale from nothing up, its top named: twice the bar is twice the money.
    const most = Math.max(1, ...starts.map(start => (start.lasted ? start.end : 0)));
    const told = (start: (typeof starts)[number]) =>
      start.lasted
        ? t('past.startLasted', { year: start.year, left: format(start.end) })
        : t('past.startShort', { year: start.year, age: start.runsOutAge });
    // A changed plan or mix can leave fewer starts than the one chosen.
    const at = chosen === null ? -1 : starts.findIndex(start => start.year === chosen);
    const hardest = worst ? starts.findIndex(start => start.year === worst.year) : 0;
    return (
      <>
        <p className="past-headline">
          <strong className={share >= 0.9 ? 'positive' : share < 0.7 ? 'negative' : undefined}>
            {t('past.count', { lasted: result.lasted, total: result.total })}
          </strong>{' '}
          {t('past.lasted', { year: years![0].year })}
        </p>
        <small className="past-top muted">
          {hidden || !result.lasted ? '' : format(most, undefined, { compact: true })}
        </small>
        <div className="past-plot">
          <div className="past-strip" aria-hidden="true">
            {starts.map((start, i) => (
              <i
                key={start.year}
                className={`${start.lasted ? 'lasted' : 'short'}${i === at ? ' is-on' : ''}`}
                style={{
                  // Hidden amounts draw every start the same: the heights are the amounts.
                  height: start.lasted ? `${hidden ? 60 : (Math.max(0, start.end) / most) * 100}%` : undefined,
                }}
              />
            ))}
          </div>
          {/* Tap, drag or the arrow keys read out one start: a slider over the bars, one step a year. */}
          <input
            type="range"
            className="past-pick"
            min={0}
            max={starts.length - 1}
            step={1}
            value={at < 0 ? hardest : at}
            aria-label={t('past.strip', { lasted: result.lasted, total: result.total })}
            aria-valuetext={told(starts[at < 0 ? hardest : at]!)}
            onChange={event => setChosen(starts[Number(event.target.value)]!.year)}
            onClick={event => setChosen(starts[Number(event.currentTarget.value)]!.year)}
          />
        </div>
        <span className="past-ends muted" aria-hidden="true">
          <small>{starts[0]!.year}</small>
          <small>{starts.at(-1)!.year}</small>
        </span>
        <p className="past-reading num" aria-hidden="true">
          {at >= 0
            ? told(starts[at]!)
            : worst &&
              (worst.runsOutAge === null
                ? t('past.worstLasted', { year: worst.year })
                : t('past.worst', { year: worst.year, age: worst.runsOutAge }))}
        </p>
        <p className="form-hint">{t(result.lasted < result.total ? 'past.readShort' : 'past.read')}</p>
        {(held || (chance !== null && Math.abs(chance - share) >= APART)) && result.yearly !== null && (
          <p className="form-hint">
            {t('past.basis', {
              yours: formatPercent(realRate(input.returnPercent, input.inflationPercent), 1),
              past: formatPercent(result.yearly, 1),
            })}
          </p>
        )}
        <details className="past-all">
          <summary>{t('past.all', { count: starts.length })}</summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('past.year')}</th>
                  <th className="right">{t('past.leftOver')}</th>
                </tr>
              </thead>
              <tbody>
                {starts.map(start => (
                  <tr key={start.year}>
                    <td>{start.year}</td>
                    <td className={`right num${start.lasted ? '' : ' negative'}`}>
                      {start.lasted ? format(start.end) : t('past.shortFrom', { age: start.runsOutAge })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </>
    );
  })();
  return (
    <Card
      title={t('past.title')}
      subtitle={t('past.mixNow', { stocks: Number(mix), bonds: 100 - Number(mix) })}
      notes={[t('past.note')]}
      action={
        <Segmented<Mix>
          label={t('past.mix')}
          value={mix}
          onChange={setMix}
          options={MIXES.map(m => ({ value: m, label: `${m}%` }))}
        />
      }
    >
      {held && !read.failed ? <Held label={t('past.title')}>{body}</Held> : body}
    </Card>
  );
}
