// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Until the next income that can be relied on: what is held, what is already spoken for, and what is left to use.
import '../../i18n/text/forecast';

import { useTranslation } from 'react-i18next';

import { usePreferences } from '../../app/preferences';
import type { CashForecast } from '../../lib/api';
import { listText, sentencesText } from '../../lib/listText';
import { shortDate } from '../../lib/model';
import { InfoTip } from '../ui/ui';

type Usable = NonNullable<CashForecast['usable']>;

export function UsableCash({ usable: u }: { usable: Usable }) {
  const { t } = useTranslation('forecast');
  const { format, hidden } = usePreferences();
  // One bar of what is spoken for, then what is left, or the shortfall: each a share of all of them together.
  const parts = [
    { key: 'setAside', amount: u.setAside },
    { key: 'committed', amount: u.committed },
    { key: 'everyday', amount: u.everyday },
    { key: 'movesOut', amount: Math.max(0, -u.moves) },
    { key: u.free >= 0 ? 'free' : 'short', amount: Math.abs(u.free) },
  ] as const;
  const creditKnown = (u.credit ?? []).filter(c => c.available !== null);
  const creditLeft = creditKnown.reduce((sum, c) => sum + c.available!, 0);
  const whole = parts.reduce((sum, p) => sum + Math.max(0, p.amount), 0) || 1;
  return (
    <section className="usable" aria-label={t('usable.title')}>
      <div className="usable-head">
        <h3>
          {u.income
            ? t('usable.until', { date: shortDate(u.until), name: u.income.name })
            : t('usable.untilEnd', { date: shortDate(u.until) })}
        </h3>
        <InfoTip label={t('usable.title')}>{t('usable.info')}</InfoTip>
      </div>
      <p className={`usable-answer num ${u.free < 0 ? 'negative' : ''}`}>
        {u.free < 0 ? t('usable.short', { amount: format(-u.free) }) : t('usable.free', { amount: format(u.free) })}
      </p>
      <div className="usable-bar" aria-hidden="true">
        {parts
          .filter(p => p.amount > 0)
          .map(p => (
            <span key={p.key} className={`usable-seg ${p.key}`} style={{ flexGrow: hidden ? 1 : p.amount / whole }} />
          ))}
      </div>
      <dl className="usable-parts">
        {(
          [
            ['held', u.held, ''],
            ['freed', u.freed, '+'],
            ['moves', u.moves, 'signed'],
            ['setAside', u.setAside, '-'],
            ['committed', u.committed, '-'],
            ['everyday', u.everyday, '-'],
          ] as const
        )
          .filter(([key, amount]) => key === 'held' || amount !== 0)
          .map(([key, amount, sign]) => (
            <div key={key}>
              <dt>
                <span className={`usable-dot ${key}`} aria-hidden="true" />
                {t(`usable.parts.${key}`)}
              </dt>
              <dd className="num">
                {sign === 'signed'
                  ? format(amount, undefined, { sign: true })
                  : sign === '-'
                    ? format(-amount, undefined, { sign: true })
                    : sign === '+'
                      ? format(amount, undefined, { sign: true })
                      : format(amount)}
              </dd>
            </div>
          ))}
      </dl>
      {u.tight && (
        <p className="form-hint">
          {u.setAside > 0
            ? t('usable.tightKept', { date: shortDate(u.tight.date), amount: format(u.tight.left) })
            : t('usable.tight', { date: shortDate(u.tight.date), amount: format(u.tight.left) })}
        </p>
      )}
      {u.unsure.length > 0 && (
        <p className="form-hint">
          {t('usable.unsure', {
            list: listText(
              u.unsure.map(i =>
                t('usable.unsureItem', { name: i.name, amount: format(i.amount), date: shortDate(i.date) }),
              ),
            ),
          })}
        </p>
      )}
      {u.locked.length > 0 && (
        <p className="form-hint">
          {t('usable.locked', {
            list: listText(
              u.locked.map(a =>
                t('usable.lockedItem', {
                  name: a.name,
                  amount: a.amount === null ? t('usable.unknown') : format(a.amount),
                  until: a.date ? shortDate(a.date) : String(a.year),
                }),
              ),
            ),
          })}
        </p>
      )}
      {u.credit && (creditLeft > 0 || creditKnown.length < u.credit.length) && (
        <p className="form-hint">
          {sentencesText([
            creditLeft > 0 && t('usable.credit', { amount: format(creditLeft), count: creditKnown.length }),
            u.credit.some(c => c.available === null) &&
              t('usable.creditUnknown', {
                list: listText(u.credit.filter(c => c.available === null).map(c => c.name)),
              }),
          ])}
        </p>
      )}
    </section>
  );
}
