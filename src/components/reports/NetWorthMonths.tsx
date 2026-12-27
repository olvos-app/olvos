// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Net worth month by month: the change, and what it was made of.
import '../../i18n/text/reports';

import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRoute } from '../../app/router';
import { useRead } from '../../app/useRead';
import { usePhone } from '../../app/useWide';
import { getNetWorthMonths, type MonthRow, peek } from '../../lib/api';
import { monthShortYear } from '../../lib/dates';
import { formatNumber } from '../../lib/numbers.mjs';
import { Button } from '../ui/primitives/button';
import { ScrollTable } from '../ui/ScrollTable';
import { Card, Empty, ReadFailed, Stat } from '../ui/ui';
import { Reading } from './ReportNotes';

export function NetWorthMonths() {
  const { t } = useTranslation('reports');
  const { navigate } = useRoute();
  const { revision } = useData();
  const { currency, format, share } = usePreferences();
  const phone = usePhone();
  const { data, failed, retry } = useRead(
    () => getNetWorthMonths(currency),
    [currency],
    () => peek<{ rows: MonthRow[]; unknown: string[]; noRate?: string[] }>('reports/months', { currency }) ?? null,
    [revision],
  );
  if (!data) {
    return failed ? (
      <Card title={t('months.title')}>
        <ReadFailed what={t('months.readWhat')} failed={failed} onRetry={retry} />
      </Card>
    ) : (
      <Reading title={t('months.title')} />
    );
  }
  const { rows, unknown, noRate } = data;
  const latest = rows.at(-1);
  // A year of change, or as far back as the record goes.
  const from = rows.at(-13) ?? rows[0];
  const percent = (n: number | null, digits = 1) => (n === null ? '–' : share(n, digits, { sign: true }));
  const signed = (n: number | null) => (n === null ? '–' : format(n, undefined, { sign: true }));
  const monthName = (r: MonthRow) => {
    const month = monthShortYear(r.month);
    return r.running ? t('months.soFar', { month }) : r.rebuilt ? `${month} *` : month;
  };
  return (
    <Card
      title={t('months.title')}
      subtitle={latest ? undefined : t('months.recorded')}
      // What the columns mean sits in the card's info tip; only the note on rebuilt months stays in view.
      notes={rows.length ? [t('months.explain')] : undefined}
    >
      {failed && <ReadFailed what={t('months.readWhat')} failed={failed} onRetry={retry} />}
      {!rows.length ? (
        <Empty
          title={t('months.nothing')}
          actions={
            <Button variant="secondary" onClick={() => navigate('assets')}>
              {t('months.add')}
            </Button>
          }
        >
          {t('months.nothingText')}
        </Empty>
      ) : (
        <>
          {latest && (
            <div className="stats answer">
              <Stat className="stat-answer" label={t('months.netWorthNow')} value={format(latest.netWorth)} />
              {/* One month alone has nothing to be compared with. */}
              {rows.length > 1 && (
                <>
                  <Stat
                    label={t(latest.running ? 'months.changeSoFar' : 'months.changeIn', { month: monthName(latest) })}
                    value={signed(latest.change)}
                  />
                  <Stat
                    label={t('months.since', { month: monthName(from) })}
                    value={signed(latest.netWorth - from.netWorth)}
                  />
                </>
              )}
            </div>
          )}
          {/* What the figure above leaves out sits under it, not after every month. */}
          {!!noRate?.length && <p className="form-hint">{t('months.noRate', { names: noRate.join(', ') })}</p>}
          {/* A phone lists the months, each opening to the rest of its figures, instead of dropping columns. */}
          {phone ? (
            <ul className="nw-months" aria-label={t('months.title')}>
              {[...rows].reverse().map(r => (
                <li key={r.month}>
                  <details>
                    <summary>
                      <span className="nowrap">{monthName(r)}</span>
                      <strong className="num">{format(r.netWorth)}</strong>
                      <span className={`num${(r.change ?? 0) < 0 ? ' negative' : ''}`}>
                        <small>{t('months.change')}</small> {signed(r.change)}
                      </span>
                    </summary>
                    <dl>
                      <dt>{t('months.growth')}</dt>
                      <dd className={`num${(r.growth ?? 0) < 0 ? ' negative' : ''}`}>{signed(r.growth)}</dd>
                      <dt>{t('months.saved')}</dt>
                      <dd className="num">{signed(r.saved)}</dd>
                      <dt>{t('months.return')}</dt>
                      <dd className="num">{percent(r.percent)}</dd>
                      <dt>{t('months.fromPeak')}</dt>
                      <dd className="num">{percent(r.drawdown)}</dd>
                      <dt>{t('months.index')}</dt>
                      <dd className="num">{formatNumber(r.index)}</dd>
                    </dl>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <ScrollTable label={t('months.title')}>
              <table>
                <thead>
                  <tr>
                    <th>{t('months.month')}</th>
                    <th className="right">{t('months.netWorth')}</th>
                    <th className="right">{t('months.change')}</th>
                    <th className="right hide-sm">{t('months.saved')}</th>
                    <th className="right">{t('months.growth')}</th>
                    <th className="right hide-sm">{t('months.return')}</th>
                    <th className="right hide-sm">{t('months.index')}</th>
                    <th className="right hide-sm">{t('months.fromPeak')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows].reverse().map(r => (
                    <tr key={r.month}>
                      <td className="nowrap">{monthName(r)}</td>
                      <td className="right num">{format(r.netWorth)}</td>
                      <td className={`right num${(r.change ?? 0) < 0 ? ' negative' : ''}`}>{signed(r.change)}</td>
                      <td className="right num hide-sm">{signed(r.saved)}</td>
                      <td className={`right num hide-sm${(r.growth ?? 0) < 0 ? ' negative' : ''}`}>
                        {signed(r.growth)}
                      </td>
                      <td className="right num hide-sm">{percent(r.percent)}</td>
                      <td className="right num hide-sm">{formatNumber(r.index)}</td>
                      <td className="right num hide-sm">{percent(r.drawdown)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          )}
          {rows.some(r => r.rebuilt) && <p className="form-hint">{t('months.rebuilt')}</p>}
          {unknown.length > 0 && (
            <p className="form-hint">{t('months.unknown', { count: unknown.length, names: unknown.join(', ') })}</p>
          )}
        </>
      )}
    </Card>
  );
}
