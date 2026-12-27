// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What two yearly charges would do to the same amount over ten years: a what-if typed here, never saved, never read
// from or written to the records, and not advice.
import '../../i18n/text/fees';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { currencies } from '../../../shared/core/domain.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { FEE_YEARS, feeGap } from '../../../shared/investments/fees.mjs';
import { usePreferences } from '../../app/preferences';
import { amountText, decimalText } from '../../lib/numbers.mjs';
import { SignButton } from '../ui/SignButton';

/** Keyed by the reporting currency where it's used: an amount typed in one currency starts again in another. */
export function FeeGap() {
  const { t } = useTranslation('fees');
  const { currency, format } = usePreferences();
  const [start, setStart] = useState('');
  const [chargeA, setChargeA] = useState('');
  const [chargeB, setChargeB] = useState('');
  const [growth, setGrowth] = useState('');
  const filled = start.trim() !== '' && chargeA.trim() !== '' && chargeB.trim() !== '';
  const precision = currencies[currency as keyof typeof currencies] ?? 2;
  const result = filled
    ? feeGap({
        start: amountText(start),
        precision,
        chargeA: decimalText(chargeA),
        chargeB: decimalText(chargeB),
        growth: growth.trim() ? decimalText(growth) : '0',
      })
    : null;
  // A charge as typed, written the region's way ("0,2" or "0.2"), never with a stray sign typed into it.
  const percent = (text: string) => Number(decimalText(text)).toLocaleString(appLocale(), { maximumFractionDigits: 4 });
  const field = (label: string, value: string, set: (text: string) => void) => (
    <label>
      {label}
      <input inputMode="decimal" value={value} onChange={e => set(e.target.value)} />
    </label>
  );
  return (
    <details className="fee-gap">
      <summary>{t('gap.title')}</summary>
      <div className="fee-gap-fields">
        {field(t('gap.start', { currency }), start, setStart)}
        {field(t('gap.chargeA'), chargeA, setChargeA)}
        {field(t('gap.chargeB'), chargeB, setChargeB)}
        <div className="signed-field">
          {field(t('gap.growth'), growth, setGrowth)}
          <SignButton value={growth} onChange={setGrowth} />
        </div>
      </div>
      <div role="status" aria-live="polite">
        {filled && !result && <p className="form-hint">{t('gap.invalid', { currency })}</p>}
        {result && (
          <>
            <p className="fee-gap-result">
              <strong>
                {t('gap.difference', {
                  amount: format(Number(result.difference), currency, { digits: precision }),
                  years: FEE_YEARS,
                })}
              </strong>
            </p>
            <ul className="fee-gap-ends">
              <li>
                <span>{t('gap.end', { charge: percent(chargeA) })}</span>
                <strong className="num">{format(Number(result.a), currency, { digits: precision })}</strong>
              </li>
              <li>
                <span>{t('gap.end', { charge: percent(chargeB) })}</span>
                <strong className="num">{format(Number(result.b), currency, { digits: precision })}</strong>
              </li>
            </ul>
          </>
        )}
      </div>
      <p className="form-hint">{t('gap.assumes', { years: FEE_YEARS })}</p>
    </details>
  );
}
