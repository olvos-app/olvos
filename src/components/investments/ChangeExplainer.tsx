// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// "What changed": splits a change in value into money added, gains, income, fees and market movement.
import '../../i18n/text/investments';

import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { earnedOf } from '../../../shared/accounts/combined.mjs';
import { appLocale } from '../../../shared/core/locale.mjs';
import { sentencesText } from '../../lib/listText';
import type { CombinedChange } from '../../lib/model';
import { InfoTip, useBarWidth } from '../ui/ui';

const shortDate = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(
        new Date(`${iso}T12:00:00`),
      )
    : '';

export function ChangeExplainer({
  change,
  format,
  compact: compactProp = false,
  short = false,
}: {
  change: CombinedChange;
  format: (n: number, code?: string, options?: { sign?: boolean }) => string;
  compact?: boolean;
  /** Only the change and its two halves, money added and what it earned (Overview's answer); implies compact. */
  short?: boolean;
}) {
  const barWidth = useBarWidth();
  const { t } = useTranslation('investments');
  const compact = compactProp || short;
  const earned = earnedOf(change);
  const all = short
    ? [
        { key: 'netDeposits', value: change.netDeposits, info: true },
        { key: 'earned', value: earned, info: true },
      ]
    : [
        { key: 'netDeposits', value: change.netDeposits, info: true },
        { key: 'realized', value: change.parts.realized },
        { key: 'income', value: change.parts.income },
        { key: 'costs', value: change.costs },
        { key: 'adjustments', value: change.adjustments },
        // What is left is market movement only when everything else is known.
        change.unsplit === null
          ? { key: 'unrealized', value: change.unrealized, info: true }
          : { key: 'unsplit', value: change.unsplit, info: true },
      ];
  const rows = all
    .map(row => ({
      ...row,
      // A loss isn't "Earned -€705": the row says what happened.
      label:
        row.key === 'earned' && row.value !== null && row.value < 0
          ? t('change.rows.earned.lost')
          : t(`change.rows.${row.key as 'realized'}.label`),
      info: row.info ? t(`change.rows.${row.key as 'netDeposits'}.info`) : undefined,
    }))
    // Empty rows are dropped; an amount that couldn't be worked out (null) always shows as such.
    .filter(
      row =>
        row.value === null ||
        Math.abs(row.value) >= 0.005 ||
        !(compact || row.key === 'costs' || row.key === 'adjustments'),
    );
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value ?? 0)));
  const signed = (n: number) => format(n, undefined, { sign: true });

  return (
    <div className="stack" style={{ gap: 'var(--space-3)' }}>
      <div className="explain">
        {short ? (
          <div className="explain-row total">
            <span>
              {change.startDate ? t('change.since', { date: shortDate(change.startDate) }) : t('change.startUnknown')}
            </span>
            <span />
            {change.change === null ? (
              <strong>—</strong>
            ) : (
              <strong className={change.change > 0.004 ? 'positive' : change.change < -0.004 ? 'negative' : ''}>
                {signed(change.change)}
              </strong>
            )}
          </div>
        ) : (
          <div className="explain-row total">
            <span>
              {t('change.start')}
              {change.startDate && <small>{shortDate(change.startDate)}</small>}
            </span>
            <span />
            <strong>{change.start === null ? '—' : format(change.start)}</strong>
          </div>
        )}
        {rows.map(row => (
          <div className="explain-row" key={row.key}>
            <span>
              {row.label}
              {row.info && <InfoTip label={row.label}>{row.info}</InfoTip>}
            </span>
            <span className="explain-track" aria-hidden="true">
              {row.value !== null && (
                <i
                  className={row.value >= 0 ? 'up' : 'down'}
                  style={{ insetInlineStart: 0, width: barWidth(row.value, max) }}
                />
              )}
            </span>
            {row.value === null ? (
              <strong>—</strong>
            ) : (
              <strong className={row.value > 0.004 ? 'positive' : row.value < -0.004 ? 'negative' : ''}>
                {signed(row.value)}
              </strong>
            )}
          </div>
        ))}
        {short && !rows.length && change.change !== null && Math.abs(change.change) < 0.005 && (
          // A bare zero read as unfinished: say that it is measured, and that nothing moved.
          <p className="muted">{t('change.still')}</p>
        )}
        {!short && (
          <div className="explain-row total">
            <span>{t('change.end')}</span>
            <span />
            <strong>{change.end === null ? '—' : format(change.end)}</strong>
          </div>
        )}
      </div>
      {/* Holdings kept by hand are their own record of money moved: nothing is missing when the parts are split. */}
      {!change.cashMovementsComplete && (change.unsplit !== null || (short && earned === null)) && (
        <p className="notice">
          <TriangleAlert size={15} />
          <span>
            {sentencesText([
              change.coverageTo
                ? t('change.knownUpTo', { date: shortDate(change.coverageTo) })
                : t('change.knownFromStatements'),
              !compact && t('change.laterIsMarket'),
            ])}
          </span>
        </p>
      )}
      {change.realizedUnknown > 0 && (
        <p className="notice">
          <TriangleAlert size={15} />
          <span>{t('change.realizedUnknown', { count: change.realizedUnknown })}</span>
        </p>
      )}
      {change.unknownFlows > 0 && change.unconverted === 0 && (
        <p className="notice">
          <TriangleAlert size={15} />
          <span>{t('change.unknownFlows')}</span>
        </p>
      )}
      {change.unconverted > 0 && (
        <p className="notice">
          <TriangleAlert size={15} />
          <span>{t(compact ? 'change.unconverted' : 'change.unconvertedSplit', { count: change.unconverted })}</span>
        </p>
      )}
    </div>
  );
}
