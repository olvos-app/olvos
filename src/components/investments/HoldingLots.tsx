// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// A holding's separate saved-trade ledger, with uncertainty and broker differences kept visible.
import '../../i18n/text/lots';

import { useTranslation } from 'react-i18next';

import { appLocale } from '../../../shared/core/locale.mjs';
import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { getLots } from '../../lib/api';
import { continued, shortDate } from '../../lib/model';
import { toneOf } from '../../lib/numbers.mjs';
import { ScrollTable } from '../ui/ScrollTable';
import { InfoTip, ReadFailed } from '../ui/ui';

export function HoldingLots({ accountId, symbol }: { accountId: string; symbol: string }) {
  const { t } = useTranslation('lots');
  const { format, hidden, share } = usePreferences();
  const { revision } = useData();
  const {
    data: ledger,
    failed,
    retry,
  } = useRead(() => getLots(accountId, symbol), [accountId, symbol], undefined, [revision]);
  const failure = failed && <ReadFailed what={t('readWhat')} onRetry={retry} />;
  if (!ledger) return failure || <p role="status">{t('loading')}</p>;
  const holding = ledger.holdings[0];
  const quantity = (value: string) =>
    hidden ? '••••' : new Intl.NumberFormat(appLocale(), { maximumFractionDigits: 12 }).format(Number(value));
  const money = (value: string) => format(Number(value), ledger.currency);
  const methodName = ledger.method === 'average' ? t('averageCost') : ledger.method.toUpperCase();
  const complete = holding.status === 'complete';
  const price = typeof holding.price === 'number' && holding.price > 0 ? holding.price : null;
  return (
    // Compact and visual: a status pill, then tables; the caveat sits behind an info tip.
    <section className="lots" aria-label={t('section', { symbol })}>
      {failure}
      <div className="lots-head">
        <span className={`status ${complete ? 'ready' : 'configured'}`}>
          <i />
          {methodName}, {continued(complete ? t('complete') : t('unknown'))}
        </span>
        <InfoTip label={t('tip')}>{ledger.assumption}</InfoTip>
      </div>
      {holding.reason && <p className="muted">{t('unknownReason', { reason: holding.reason.replace(/\.$/, '') })}</p>}
      {holding.basisPending && <p className="muted">{t('basisPending')}</p>}
      {holding.corporateActions.length > 0 && (
        <ul className="lots-checks" aria-label={t('actions')}>
          {holding.corporateActions.map(action => (
            <li key={action.id}>
              <span>
                {/* The English label stays for a kind of action this version doesn't name. */}
                {t(`action.${action.type}${action.cash ? 'Cash' : ''}`, {
                  symbol: action.other ?? '',
                  ratio: action.ratio ?? '',
                  amount: action.cash ? money(action.cash) : '',
                  defaultValue: action.label,
                })}
                , {shortDate(action.date)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {holding.openLots.length > 0 && (
        <>
          <h4>{t('openLots')}</h4>
          <ScrollTable label={t('openLotsFor', { symbol })}>
            <table className="lots-table open-lots">
              <thead>
                <tr>
                  <th scope="col">{t(holding.openLots.some(lot => lot.short) ? 'opened' : 'bought')}</th>
                  <th scope="col" className="num">
                    {t('units')}
                  </th>
                  <th scope="col" className="num">
                    {t('unitCost')}
                  </th>
                  <th scope="col" className="num">
                    {t('cost')}
                  </th>
                  {price !== null && (
                    <th scope="col" className="num">
                      {t('gain')}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {holding.openLots.map(lot => {
                  // The lot at today's price against what it cost: its own gain or loss, in money and in percent.
                  const cost = Number(lot.cost);
                  const gain = price === null ? null : Number(lot.quantity) * price - cost;
                  const tone = toneOf(gain) ?? '';
                  return (
                    <tr key={lot.id}>
                      <td>{shortDate(lot.date)}</td>
                      <td className="num">{quantity(lot.quantity)}</td>
                      <td className="num">{money(lot.unitCost)}</td>
                      <td className="num">{money(lot.cost)}</td>
                      {gain !== null && (
                        <td className={`num lot-gain ${tone}`}>
                          {format(gain, ledger.currency, { sign: true })}
                          {cost > 0 && <small>{share((gain / cost) * 100, 1, { sign: true })}</small>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollTable>
        </>
      )}
      {complete && !holding.openLots.length && <p className="muted">{t('noOpenLots')}</p>}
      {holding.disposals.length > 0 && (
        <>
          <h4>{t('recentSales')}</h4>
          <ScrollTable label={t('recentSalesOf', { symbol })}>
            <table className="lots-table">
              <thead>
                <tr>
                  <th scope="col">{t('sold')}</th>
                  <th scope="col" className="num">
                    {t('units')}
                  </th>
                  <th scope="col" className="num">
                    {t('costBasis')}
                  </th>
                  <th scope="col" className="num">
                    {t('gainLoss')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {holding.disposals
                  .slice(-5)
                  .reverse()
                  .map((sale, index) => (
                    <tr key={`${sale.date}:${index}`}>
                      <td>
                        {shortDate(sale.date)}
                        <small className="muted tax-block">
                          {t('saleTitle', { proceeds: money(sale.proceeds), days: sale.holdingPeriodDays })}
                        </small>
                        {sale.basisPending && <small className="muted tax-block">{t('saleBasisPending')}</small>}
                      </td>
                      <td className="num">{quantity(sale.quantity)}</td>
                      <td className="num">{money(sale.costBasis)}</td>
                      {sale.realisedGain === null ? (
                        <td className="num muted">{t('unknown')}</td>
                      ) : (
                        <td className={`num ${toneOf(Number(sale.realisedGain)) ?? ''}`}>
                          {Number(sale.realisedGain) > 0 ? '+' : ''}
                          {money(sale.realisedGain)}
                        </td>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </ScrollTable>
        </>
      )}
      <ul className="lots-checks">
        {Object.entries(holding.crossCheck).map(([key, check]) => (
          <li key={key}>
            <span>{key === 'costBasis' ? t('openCostBasis') : t('realisedGainLoss')}</span>
            {check.difference === null ? (
              <small>
                {key === 'realisedGain' && holding.disposals.some(sale => sale.basisPending)
                  ? t('basisPending')
                  : check.reason}
              </small>
            ) : Number(check.difference) === 0 ? (
              <span className="status ready" title={t('difference', { amount: money(check.difference) })}>
                <i />
                {t('matches')}
              </span>
            ) : (
              <span className="status configured">
                <i />
                {t('difference', { amount: money(check.difference) })}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
