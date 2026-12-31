// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
// Why net worth changed: from the chart's first day to its last, each part's change and what moved it.
import '../../i18n/text/overview';

import { TriangleAlert } from 'lucide-react';
import { Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useData } from '../../app/data';
import { usePreferences } from '../../app/preferences';
import { useRead } from '../../app/useRead';
import { LoadState } from '../../components/ui/LoadState';
import { Dialog, InfoTip, useBarWidth } from '../../components/ui/ui';
import { getNetWorthChanges, type Insights, type NetWorthChanges, peek } from '../../lib/api';
import { netWorthSeries, shortDate } from '../../lib/model';
import { fromMinor, placesOf, whyBridge } from '../../lib/netWorthWhy';

type Cause = 'moneyIn' | 'moneyOut' | 'moved' | 'contributions' | 'market' | 'valuations' | 'paidDown' | 'added';
type Part = 'cash' | 'investments' | 'other' | 'debts';

export function NetWorthWhy({ insights, onClose }: { insights: Insights; onClose: () => void }) {
  const { t } = useTranslation('overview');
  const { workspace } = useData();
  const { value, currency, fx, format, estimateHistory } = usePreferences();
  const barWidth = useBarWidth();
  const histories = useMemo(() => ({ ...(insights.cash || {}), ...insights.accounts }), [insights]);
  // The same points the chart draws, account by account.
  const points = useMemo(
    () =>
      workspace
        ? netWorthSeries(workspace, histories, value, insights.fx, placesOf(currency), true, {
            estimate: estimateHistory,
          })
        : [],
    [workspace, histories, currency, fx], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const first = points[0];
  const last = points.at(-1);
  const ask = first && last ? { from: first.date, to: last.date, currency } : null;
  // The causes of these two days in this currency only: another question's never explain this change.
  const {
    data: changes,
    failed,
    retry,
  } = useRead<NetWorthChanges | null>(
    () => (ask ? getNetWorthChanges(ask.from, ask.to, ask.currency) : Promise.resolve(null)),
    [ask?.from, ask?.to, ask?.currency],
    () => (ask ? (peek<NetWorthChanges>('networth/changes', ask) ?? null) : null),
  );
  const bridge = useMemo(
    () => (workspace && first && last ? whyBridge(workspace, histories, first, last, currency, changes) : null),
    [workspace, histories, first, last, currency, changes],
  );
  if (!bridge || !first || !last) return null;
  const money = (n: bigint) => fromMinor(n, currency);
  const signed = (n: bigint) => format(money(n), undefined, { sign: true });
  const tone = (n: bigint) => (n > 0n ? 'positive' : n < 0n ? 'negative' : '');
  const known = changes !== null;
  // A part that held still says nothing, unless it is one with a gap to explain.
  const parts = bridge.parts.filter(
    p => p.change !== 0n || (known && (p.causes.length || bridge.gaps.some(g => g.part === p.key))),
  );
  // Only a gap in an account's history (a start value from a later day) puts change outside it.
  const gapIn = (key: string) =>
    bridge.gaps.some(g => g.part === key && !g.reason && g.from) &&
    !bridge.gaps.some(g => g.part === key && (g.reason || !g.from));
  // Any gap leaves the causes short of the part's change; the difference is shown as its own row, so the rows always
  // add up (named as outside the known history, or as not split yet), never as a cause.
  const gapped = (key: string) => bridge.gaps.some(g => g.part === key);
  const rows = parts.flatMap(p => [
    p.change,
    ...(known ? p.causes.map(c => c.value) : []),
    ...(known && gapped(p.key) ? [p.change - p.causes.reduce((sum, c) => sum + c.value, 0n)] : []),
  ]);
  if (known && bridge.unexplained) rows.push(bridge.unexplained);
  const max = Math.max(1, ...rows.map(n => Math.abs(money(n))));
  const track = (n: bigint) => (
    <span className="explain-track" aria-hidden="true">
      {n !== 0n && (
        <i className={n > 0n ? 'up' : 'down'} style={{ insetInlineStart: 0, width: barWidth(money(n), max) }} />
      )}
    </span>
  );
  // An overdraft moves with the payments that caused it, so here it is part of cash.
  const overdrawn = workspace?.accounts.some(a => a.overdraftOf && a.status !== 'hidden');
  const partName = (part: string) =>
    part === 'cash' && overdrawn ? t('why.cashAndOverdrafts') : t(`page.parts.${part as Part}`);
  const rest = (part: (typeof bridge.parts)[number]) =>
    part.change - part.causes.reduce((sum, cause) => sum + cause.value, 0n);

  return (
    <Dialog title={t('why.title')} onClose={onClose}>
      <div className="why">
        <p className="why-span">{t('why.span', { from: shortDate(first.date), to: shortDate(last.date) })}</p>
        <div className="explain">
          <div className="explain-row total">
            <span>{t('why.start')}</span>
            <span />
            <strong>{format(money(bridge.startTotal))}</strong>
          </div>
          {parts.map(part => (
            <Fragment key={part.key}>
              <div className="explain-row why-part">
                <span>{partName(part.key)}</span>
                {track(part.change)}
                <strong className={tone(part.change)}>{signed(part.change)}</strong>
              </div>
              {known &&
                part.causes.map(cause => (
                  <div className="explain-row why-cause" key={cause.key}>
                    <span>{t(`why.causes.${cause.key as Cause}`)}</span>
                    {track(cause.value)}
                    <strong className={tone(cause.value)}>{signed(cause.value)}</strong>
                  </div>
                ))}
              {known && gapped(part.key) && rest(part) !== 0n && (
                <div className="explain-row why-cause muted" key="rest">
                  <span>{t(gapIn(part.key) ? 'why.outsideHistory' : 'why.unsplit')}</span>
                  {track(rest(part))}
                  <strong>{signed(rest(part))}</strong>
                </div>
              )}
            </Fragment>
          ))}
          {known && bridge.unexplained !== null && bridge.unexplained !== 0n && (
            <div className="explain-row why-part">
              <span>
                {t('why.unexplained')}
                <InfoTip label={t('why.unexplained')}>{t('why.unexplainedInfo')}</InfoTip>
              </span>
              {track(bridge.unexplained)}
              <strong className={tone(bridge.unexplained)}>{signed(bridge.unexplained)}</strong>
            </div>
          )}
          <div className="explain-row total">
            <span>{t('why.end')}</span>
            <span />
            <strong>{format(money(bridge.endTotal))}</strong>
          </div>
        </div>
        {failed && !known ? (
          <LoadState label={t('why.causesLabel')} error={t('why.failed')} retry={retry} />
        ) : !known ? (
          <LoadState label={t('why.causesLabel')} rows={2} />
        ) : (
          bridge.gaps.length > 0 && (
            <div className="notice why-gaps">
              <TriangleAlert size={15} aria-hidden="true" />
              <ul>
                {bridge.gaps.map(gap => (
                  <li key={`${gap.part}:${gap.reason ?? ''}`}>
                    {gap.reason === 'direction'
                      ? t('why.gapDirection', { part: partName(gap.part) })
                      : gap.from
                        ? t('why.gap', { part: partName(gap.part), date: shortDate(gap.from) })
                        : t('why.gapUnknown', { part: partName(gap.part) })}
                  </li>
                ))}
                <li>{t('why.gapNote')}</li>
              </ul>
            </div>
          )
        )}
      </div>
    </Dialog>
  );
}
