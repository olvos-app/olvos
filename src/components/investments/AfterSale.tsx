// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// What each sold listing's price did 30, 90 and 365 days after the sale, from saved daily closes; never a verdict.
// On a holding's page (`symbols`), only that holding's sales, across every account.
import '../../i18n/text/investments';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { usePhone } from '../../app/useWide';
import { type AfterSaleResult, getAfterSale } from '../../lib/api';
import { benchmarkName, parseBenchmark } from '../../lib/benchmarks';
import { shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { HoldingAvatar } from '../identity/Avatar';
import { PhoneRows } from '../ui/PhoneRows';
import { ScrollTable } from '../ui/ScrollTable';
import { Card } from '../ui/ui';

const SHOWN = 12;
/** How often, and how many times, to look again while prices are being fetched. */
const LOOK_EVERY = 20_000;
const LOOKS = 6;

export function AfterSale({ accountId, symbols }: { accountId?: string; symbols?: string[] }) {
  const symbol = symbols?.length ? symbols.join(',') : null;
  const { t } = useTranslation('investments');
  const { period, workspace } = useData();
  const { benchmark } = usePreferences();
  const phone = usePhone();
  const [data, setData] = useState<AfterSaleResult | null>(null);
  const [all, setAll] = useState(false);
  // Prices asked for in the background arrive a little later: while some are awaited, look again a few times.
  const [look, setLook] = useState(0);
  const question = `${symbol ? `symbol:${symbol}` : `${period.start}|${period.end}`}|${accountId ?? ''}|${benchmark}`;
  useEffect(() => setLook(0), [question, workspace]);
  // Another question (another holding, period or benchmark): nothing of the last answer is shown meanwhile.
  useEffect(() => {
    setData(null);
    setAll(false);
  }, [question]);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const when = symbols?.length ? { symbols } : { from: period.start, to: period.end };
    getAfterSale({ ...when, accountId, benchmark: parseBenchmark(benchmark) }, look)
      .then(result => {
        if (!live) return;
        setData(result);
        const awaited = result.waiting > 0 || result.benchmark === 'loading';
        if (awaited && look < LOOKS) timer = window.setTimeout(() => setLook(n => n + 1), LOOK_EVERY);
      })
      .catch(() => live && look === 0 && setData(null));
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `question` holds the symbols, period, account and benchmark
  }, [question, workspace, look]);
  if (!data || !data.rows.length) return null;
  const move = (n: number | null) =>
    n === null ? (
      <span className="muted">—</span>
    ) : (
      <span className={toneOf(n)}>
        {(n / 100).toLocaleString(appLocale(), {
          style: 'percent',
          maximumFractionDigits: 1,
          signDisplay: 'exceptZero',
        })}
      </span>
    );
  const rows = all ? data.rows : data.rows.slice(0, SHOWN);
  const known = data.summary.filter(s => s.known > 0);
  return (
    <Card
      title={t('afterSale.title')}
      subtitle={t(
        symbol ? 'afterSale.subtitleHolding' : data.omitted > 0 ? 'afterSale.subtitleRecent' : 'afterSale.subtitle',
        {
          count: data.rows.length,
        },
      )}
    >
      {known.length > 0 && (
        <ul className="after-sale-summary">
          {known.map(s => (
            <li key={s.days}>
              <strong>{t(`afterSale.days.${s.days}`)}</strong>
              <span>{t('afterSale.higher', { higher: s.higher, count: s.known })}</span>
              <span>
                {t('afterSale.average')} {move(s.average)}
              </span>
              {!!s.compared && (
                <span>
                  {t('afterSale.ahead', { ahead: s.ahead, count: s.compared, name: benchmarkName(benchmark) })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {phone && !symbol ? (
        <PhoneRows
          label={t('afterSale.title')}
          rows={rows.map((row, i) => ({
            key: `${row.symbol}:${row.soldOn}:${i}`,
            mark: <HoldingAvatar {...(row.logo ?? { symbol: null })} name={row.name} size={32} />,
            name: row.name,
            detail: `${t('afterSale.sold')} ${shortDate(row.soldOn)}`,
            value: row.status === 'ready' ? move(row.latest?.move ?? null) : '—',
            note:
              row.status === 'ready'
                ? t('afterSale.latest')
                : t(row.status === 'waiting' ? 'afterSale.fetching' : 'afterSale.noPrices'),
            facts: data.summary.map(s => ({
              label: t(`afterSale.days.${s.days}`),
              value: move(row.after[s.days] ?? null),
            })),
          }))}
        />
      ) : (
        <ScrollTable label={t('afterSale.title')}>
          <table className="after-sale-table">
            <thead>
              <tr>
                {/* On a holding's page every row is the same listing: no name column. */}
                {!symbol && <th scope="col">{t('afterSale.sold')}</th>}
                <th scope="col">{t('afterSale.on')}</th>
                {data.summary.map(s => (
                  <th scope="col" key={s.days} className="num">
                    {t(`afterSale.days.${s.days}`)}
                  </th>
                ))}
                <th scope="col" className="num">
                  {t('afterSale.latest')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={`${row.symbol}:${row.soldOn}:${i}`}>
                  {symbol ? (
                    <th scope="row" className="nowrap">
                      {shortDate(row.soldOn)}
                    </th>
                  ) : (
                    <>
                      <th scope="row">{row.name}</th>
                      <td className="nowrap">{shortDate(row.soldOn)}</td>
                    </>
                  )}
                  {row.status === 'ready' ? (
                    <>
                      {data.summary.map(s => (
                        <td key={s.days} className="num">
                          {move(row.after[s.days])}
                        </td>
                      ))}
                      <td className="num">{move(row.latest?.move ?? null)}</td>
                    </>
                  ) : (
                    <td colSpan={data.summary.length + 1} className="muted">
                      {t(row.status === 'waiting' ? 'afterSale.fetching' : 'afterSale.noPrices')}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      )}
      {data.rows.length > SHOWN && (
        <button className="text-button" onClick={() => setAll(shown => !shown)} aria-expanded={all}>
          {all ? t('afterSale.fewer') : t('afterSale.all', { count: data.rows.length })}
        </button>
      )}
      {data.omitted > 0 && (
        <p className="form-hint">
          {t(symbol ? 'afterSale.omittedHolding' : 'afterSale.omitted', {
            shown: data.rows.length,
            count: data.omitted,
          })}
        </p>
      )}
      {data.waiting > 0 && <p className="form-hint">{t('afterSale.waiting', { count: data.waiting })}</p>}
      <p className="form-hint">{t('afterSale.note')}</p>
    </Card>
  );
}
