// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// The bar being read, in words: its day, its prices, the change since the bar before, and the compared listing's.
import '../../../i18n/text/chart';

import type { KLineData } from 'klinecharts';
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../../shared/core/locale.mjs';
import { toneOf } from '../../../lib/numbers.mjs';

const signed = (n: number) =>
  `${n >= 0 ? '+' : '−'}${Math.abs(n).toLocaleString(appLocale(), { maximumFractionDigits: 2, minimumFractionDigits: 2 })}%`;

export function ReadOut({
  pending,
  reading,
  before,
  candles,
  hasVolume,
  name,
  compare,
  since,
  date,
  format,
  spoken,
}: {
  /** No history yet: the line keeps its room with nothing to read out. */
  pending: boolean;
  reading: KLineData | null;
  /** The bar before it: the change is against that, as a day's change is said everywhere else. */
  before?: KLineData;
  /** Open, high and low are drawn, so they are read out too. */
  candles: boolean;
  hasVolume: boolean;
  name: string;
  compare?: { name: string } | null;
  since: (bar: KLineData) => { own: number | null; other: number | null };
  date: (bar: KLineData) => string;
  format: (n: number) => string;
  /** Moved by keyboard: each bar is said as it is reached. */
  spoken: boolean;
}) {
  const { t } = useTranslation('chart');
  const line = useRef<HTMLParagraphElement>(null);
  const room = useRef(0);
  useLayoutEffect(() => {
    if (line.current) room.current = line.current.offsetHeight;
  });
  if (pending) return <p className="price-chart-read" style={{ minHeight: room.current || undefined }} />;
  if (!reading) return null;
  const change = before ? ((reading.close - before.close) / before.close) * 100 : null;
  return (
    <p ref={line} className="price-chart-read num" aria-live={spoken ? 'polite' : 'off'}>
      <strong>{date(reading)}</strong>
      {candles && (
        <>
          <span>
            {t('price.open')} <b>{format(reading.open)}</b>
          </span>
          <span>
            {t('price.high')} <b>{format(reading.high)}</b>
          </span>
          <span>
            {t('price.low')} <b>{format(reading.low)}</b>
          </span>
        </>
      )}
      <span>
        {t('price.close')} <b>{format(reading.close)}</b>
      </span>
      {change !== null && <span className={toneOf(change)}>{signed(change)}</span>}
      {hasVolume && reading.volume ? (
        <span>
          {t('price.volume')}{' '}
          <b>{reading.volume.toLocaleString(appLocale(), { notation: 'compact', maximumFractionDigits: 1 })}</b>
        </span>
      ) : null}
      {compare && since(reading).own !== null && (
        <span>
          {name} <b>{signed(since(reading).own!)}</b>
        </span>
      )}
      {compare && since(reading).other !== null && (
        <span>
          {compare.name} <b>{signed(since(reading).other!)}</b>
        </span>
      )}
    </p>
  );
}
